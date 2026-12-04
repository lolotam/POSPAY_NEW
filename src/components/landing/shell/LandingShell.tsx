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
 * The class that tells the stylesheet the page is alive.
 *
 * The reveal styles only apply under it, so the content stays visible when
 * the script does not run.
 */
const BOOT_SCRIPT =
  "(function(){var root=document.getElementById('lp-root');if(root){root.classList.add('lp-js');}})();"

/**
 * The frame of every landing page.
 *
 * The language comes from the path, so the server sends the page in the right
 * direction and the right words before any script runs. The inline script
 * marks the page for the reveal styles before the first paint.
 */
export function LandingShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? '/'
  const locale = localeFromPathname(pathname)
  const dir = dirOf(locale)

  return (
    <MotionConfig reducedMotion="user">
      <div id="lp-root" className="lp-root" lang={locale} dir={dir}>
        <script dangerouslySetInnerHTML={{ __html: BOOT_SCRIPT }} />
        <HtmlLocale lang={locale} dir={dir} />
        <ScrollProgress />
        <LandingNav />
        <main>{children}</main>
        <LandingFooter />
        <CookieConsent />
      </div>
    </MotionConfig>
  )
}

export default LandingShell
