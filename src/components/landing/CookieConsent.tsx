'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { motion, AnimatePresence } from 'framer-motion'
import { Cookie } from 'lucide-react'
import { getDictionary } from '@/components/landing/i18n'
import { localizedHref } from '@/components/landing/i18n/locale'
import type { LandingLocale } from '@/components/landing/i18n/types'

const STORAGE_KEY = 'cookie-consent'
/** What the browser stores once the notice has been dismissed. */
const ACKNOWLEDGED = 'acknowledged'

/**
 * The cookie notice of the landing site.
 *
 * The words come from the dictionary of the language of the page, and the
 * privacy link is resolved through the language helper, so a visitor on
 * `/en/contact` reads the notice in English and lands on the English privacy
 * page. The notice is an acknowledgement only: dismissing it records that it
 * was seen, so it is not shown again. It stores no preference, and it stays
 * usable when the browser blocks site storage.
 */
export default function CookieConsent({ locale }: { locale: LandingLocale }) {
  const dictionary = getDictionary(locale).cookieBanner
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    // A browser that blocks site storage throws here. The notice still has to
    // appear and still has to be dismissible, so the read never escapes.
    let stored: string | null = null
    try {
      stored = localStorage.getItem(STORAGE_KEY)
    } catch {
      stored = null
    }

    if (stored) return

    const timer = setTimeout(() => setVisible(true), 1500)
    return () => clearTimeout(timer)
  }, [])

  function handleAcknowledge() {
    // A browser that blocks site storage, or a full quota, throws on write.
    // The notice closes either way, so the visitor is never stuck with it.
    setVisible(false)

    try {
      localStorage.setItem(STORAGE_KEY, ACKNOWLEDGED)
    } catch {
      // Nothing to do: the notice was dismissed for this visit.
    }

    window.dispatchEvent(
      new CustomEvent('cookie-consent-change', { detail: { state: ACKNOWLEDGED } }),
    )
  }

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ y: 100, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 100, opacity: 0 }}
          transition={{ type: 'spring', damping: 25, stiffness: 200 }}
          className="fixed bottom-0 inset-x-0 z-[100] p-4 sm:p-6"
        >
          <div className="max-w-4xl mx-auto rounded-2xl border border-white/20 bg-zinc-900/90 backdrop-blur-xl shadow-2xl shadow-black/30 overflow-hidden">
            {/* Main banner */}
            <div className="p-5 sm:p-6">
              <div className="flex items-start gap-4">
                <div className="flex-shrink-0 w-10 h-10 rounded-md bg-gradient-to-br from-blue-500 to-violet-500 flex items-center justify-center">
                  <Cookie className="w-5 h-5 text-white" />
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="text-base font-semibold text-white mb-1">{dictionary.title}</h3>
                  <p className="text-sm text-zinc-400 leading-relaxed">
                    {dictionary.body}{' '}
                    <Link
                      href={localizedHref('/privacy', locale)}
                      className="lp-cookie__link text-emerald-400 hover:underline font-medium"
                    >
                      {dictionary.privacyLabel}
                    </Link>
                  </p>
                </div>
              </div>

              {/* Button */}
              <div className="mt-5">
                <button
                  type="button"
                  onClick={handleAcknowledge}
                  className="px-5 py-2.5 text-sm font-semibold text-white bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-700 hover:to-emerald-600 rounded-md transition-all shadow-lg shadow-emerald-600/25 hover:shadow-emerald-600/40"
                >
                  {dictionary.accept}
                </button>
              </div>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
