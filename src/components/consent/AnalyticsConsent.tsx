'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import { usePathname } from 'next/navigation'
import Link from 'next/link'
import { dirOf, localeFromPathname, localizedHref } from '@/components/landing/i18n/locale'
import type { LandingLocale } from '@/components/landing/i18n/types'
import { Button } from '@/components/ui/button'
import { isResetTokenPath } from '@/lib/navigation/reset-token-paths'
import { readConsent, writeConsent, type AnalyticsConsentValue } from './consent-storage'

const GA_ID_PATTERN = /^G-[A-Z0-9]+$/
const GA_SCRIPT_ID = 'pospay-ga-gtag'

declare global {
  interface Window {
    dataLayer?: unknown[]
    gtag?: (...args: unknown[]) => void
  }
}

const COPY: Record<
  LandingLocale,
  { label: string; message: string; accept: string; decline: string; privacy: string }
> = {
  en: {
    label: 'Cookie consent',
    message:
      'We use analytics cookies to understand how the site is used. They load only if you accept.',
    accept: 'Accept',
    decline: 'Decline',
    privacy: 'Privacy policy',
  },
  ar: {
    label: 'الموافقة على ملفات تعريف الارتباط',
    message:
      'نستخدم ملفات تعريف الارتباط التحليلية لفهم استخدام الموقع. لا يتم تحميلها إلا إذا وافقت.',
    accept: 'موافق',
    decline: 'رفض',
    privacy: 'سياسة الخصوصية',
  },
}

const emptySubscribe = () => () => {}

function useIsMounted(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  )
}

function loadGoogleAnalytics(measurementId: string): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return
  if (!GA_ID_PATTERN.test(measurementId)) return
  // Guard against double-inserting the script if consent is triggered more than once.
  if (document.getElementById(GA_SCRIPT_ID)) return

  // The standard snippet: gtag.js only processes Arguments objects from dataLayer, so a plain
  // array pushed from TypeScript would be ignored. The id is validated above, so inlining it is safe.
  const init = document.createElement('script')
  init.textContent = `window.dataLayer=window.dataLayer||[];window.gtag=function(){window.dataLayer.push(arguments);};window.gtag('js',new Date());window.gtag('config','${measurementId}');`
  document.head.appendChild(init)

  const script = document.createElement('script')
  script.id = GA_SCRIPT_ID
  script.async = true
  script.src = `https://www.googletagmanager.com/gtag/js?id=${measurementId}`
  document.head.appendChild(script)
}

export interface AnalyticsConsentProps {
  measurementId: string
  /** Resolved request locale on non-landing pages; omitted on landing pages so the banner follows the pathname. */
  appLocale?: LandingLocale
}

export function AnalyticsConsent({ measurementId, appLocale }: AnalyticsConsentProps) {
  const mounted = useIsMounted()
  // Deferred behind `mounted` so SSR and initial hydration both render nothing.
  const [consent, setConsent] = useState<AnalyticsConsentValue | null>(() => readConsent())
  const pathname = usePathname()
  const isReset = isResetTokenPath(pathname)

  useEffect(() => {
    if (!mounted || isReset) return
    if (consent === 'granted') {
      loadGoogleAnalytics(measurementId)
    }
  }, [mounted, consent, measurementId, isReset])

  if (!mounted || isReset || consent !== null) {
    return null
  }

  const locale = appLocale ?? localeFromPathname(pathname)
  const dir = dirOf(locale)
  const copy = COPY[locale]
  const privacyHref = localizedHref('/privacy', locale)

  function handleAccept() {
    writeConsent('granted')
    setConsent('granted')
    loadGoogleAnalytics(measurementId)
  }

  function handleDecline() {
    writeConsent('denied')
    setConsent('denied')
  }

  return (
    <div
      role="region"
      aria-label={copy.label}
      lang={locale}
      dir={dir}
      className="fixed inset-x-0 bottom-0 z-50 w-full p-3 sm:p-4"
    >
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-3 rounded-lg border border-pp-border bg-pp-surface p-4 text-pp-fg shadow-lg sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm leading-relaxed text-pp-fg">
          {copy.message}{' '}
          {appLocale ? (
            // App/tenant pages redirect to the public landing host for privacy; a native
            // anchor avoids Next RSC prefetch and cross-host navigation errors there.
            <a href={privacyHref} className="font-medium underline">
              {copy.privacy}
            </a>
          ) : (
            <Link href={privacyHref} className="font-medium underline">
              {copy.privacy}
            </Link>
          )}
        </p>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button type="button" variant="outline" onClick={handleAccept}>
            {copy.accept}
          </Button>
          <Button type="button" variant="outline" onClick={handleDecline}>
            {copy.decline}
          </Button>
        </div>
      </div>
    </div>
  )
}
