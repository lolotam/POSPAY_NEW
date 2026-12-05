'use client'

import { usePathname } from 'next/navigation'
import { MotionConfig } from 'framer-motion'
import CookieConsent from '@/components/landing/CookieConsent'
import { dirOf, localeFromPathname } from '@/components/landing/i18n/locale'
import { ScrollProgress } from '@/components/landing/motion/ScrollProgress'
import { HtmlLocale } from './HtmlLocale'
import { LandingFooter } from './LandingFooter'
import { LandingNav } from './LandingNav'

/**
 * The frame of every landing page.
 *
 * The language comes from the path, so the server sends the page in the right
 * direction and the right words before any script runs. Nothing here hides
 * content before its observer is installed: a reveal arms itself once it knows
 * it is below the fold, so a chunk that never loads leaves the page readable.
 */
export function LandingShell({
  children,
  year,
}: {
  children: React.ReactNode
  /** The copyright year, computed on the server so both renders agree. */
  year: number
}) {
  const pathname = usePathname() ?? '/'
  const locale = localeFromPathname(pathname)
  const dir = dirOf(locale)

  return (
    <MotionConfig reducedMotion="user">
      <div id="lp-root" className="lp-root" lang={locale} dir={dir}>
        <HtmlLocale lang={locale} dir={dir} />
        <ScrollProgress />
        <LandingNav />
        <main>{children}</main>
        <LandingFooter year={year} />
        {/* With analytics configured, the root consent banner replaces this notice so only one shows. */}
        {!process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID && <CookieConsent locale={locale} />}
      </div>
    </MotionConfig>
  )
}

export default LandingShell
