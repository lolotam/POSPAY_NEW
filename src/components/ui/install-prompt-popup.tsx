'use client'

import { useState, useEffect, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useTranslations } from 'next-intl'
import { Download, X, Share, Bookmark, ExternalLink, Globe } from 'lucide-react'
import { useInstallPrompt } from '@/hooks/useInstallPrompt'
import { Button } from './button'

function subscribeNoop(cb: () => void) { void cb; return () => {} }
function getIsStandalone() {
  return typeof window !== 'undefined' && window.matchMedia('(display-mode: standalone)').matches
}
function getIsIOSSafari() {
  if (typeof window === 'undefined') return false
  const ua = navigator.userAgent
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  if (!isIOS) return false
  // On iOS, Safari doesn't have CriOS (Chrome), FxiOS (Firefox), EdgiOS (Edge) etc in UA
  return !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua)
}

export function InstallPromptPopup() {
  const t = useTranslations('ui')
  const { isInstalled, isIOS, install, canInstall } = useInstallPrompt()
  const isStandalone = useSyncExternalStore(subscribeNoop, getIsStandalone, () => false)
  const isSafari = useSyncExternalStore(subscribeNoop, getIsIOSSafari, () => false)
  const [visible, setVisible] = useState(false)
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true)
  }, [])

  useEffect(() => {
    if (isStandalone || isInstalled) return
    const timer = setTimeout(() => setVisible(true), 2000)
    return () => clearTimeout(timer)
  }, [isStandalone, isInstalled])

  if (!mounted || isStandalone || isInstalled) return null

  const handleDismiss = () => {
    setVisible(false)
  }

  const handleInstall = async () => {
    const accepted = await install()
    if (accepted) {
      setVisible(false)
    }
  }

  return createPortal(
    <div
      className={`fixed bottom-6 end-6 z-50 w-80 max-w-[calc(100vw-3rem)] transition-all duration-300 ease-out ${
        visible
          ? 'translate-y-0 opacity-100'
          : 'translate-y-8 opacity-0 pointer-events-none'
      }`}
    >
      <div className="relative bg-pp-surface border border-pp-border rounded-pp-xl shadow-pp-lg p-5 text-pp-fg">
        {/* Close button */}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={handleDismiss}
          aria-label={t('installPrompt.dismiss')}
          className="absolute top-2 end-2 min-h-[44px] min-w-[44px] xl:min-h-8 xl:min-w-8 text-pp-fg-muted hover:text-pp-fg hover:bg-pp-surface-2 rounded-pp-md"
        >
          <X size={16} aria-hidden="true" />
        </Button>

        <div className="flex items-start gap-4">
          {/* Icon */}
          <div className="w-12 h-12 rounded-pp-md bg-pp-success-soft flex items-center justify-center flex-shrink-0">
            <Download size={22} className="text-pp-success" aria-hidden="true" />
          </div>

          <div className="flex-1 min-w-0">
            <h3 className="text-pp-sm font-semibold text-pp-fg pe-8">
              {t('installPrompt.title')}
            </h3>

            {isIOS && isSafari ? (
              <p className="text-pp-xs text-pp-fg-muted mt-1 leading-relaxed">
                {t.rich('installPrompt.iosSafari', {
                  icon: () => <Share size={12} className="inline text-pp-fg-soft mx-0.5" aria-hidden="true" />,
                  action: (chunks) => <span className="text-pp-fg font-medium">{chunks}</span>,
                })}
              </p>
            ) : isIOS && !isSafari ? (
              <div className="mt-1.5 space-y-2">
                <div className="flex items-start gap-2">
                  <Globe size={13} className="text-pp-success mt-0.5 flex-shrink-0" aria-hidden="true" />
                  <p className="text-pp-xs text-pp-fg-muted leading-relaxed">
                    {t.rich('installPrompt.iosOther', {
                      browser: (chunks) => <span className="text-pp-fg font-medium">{chunks}</span>,
                    })}
                  </p>
                </div>
              </div>
            ) : canInstall ? (
              <>
                <p className="text-pp-xs text-pp-fg-muted mt-1">
                  {t('installPrompt.subtitle')}
                </p>
                <Button
                  type="button"
                  onClick={handleInstall}
                  fullWidth
                  className="mt-3 min-h-[44px] xl:min-h-8 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover text-pp-xs font-semibold rounded-pp-md"
                >
                  {t('installPrompt.installButton')}
                </Button>
              </>
            ) : (
              <div className="mt-1.5 space-y-2">
                <div className="flex items-start gap-2">
                  <Bookmark size={13} className="text-pp-success mt-0.5 flex-shrink-0" aria-hidden="true" />
                  <p className="text-pp-xs text-pp-fg-muted leading-relaxed">
                    {t.rich('installPrompt.bookmarkHint', {
                      action: (chunks) => <span className="text-pp-fg font-medium">{chunks}</span>,
                    })}
                  </p>
                </div>
                <div className="flex items-start gap-2">
                  <ExternalLink size={13} className="text-pp-success mt-0.5 flex-shrink-0" aria-hidden="true" />
                  <p className="text-pp-xs text-pp-fg-muted leading-relaxed">
                    {t.rich('installPrompt.shortcutHint', {
                      action: (chunks) => <span className="text-pp-fg font-medium">{chunks}</span>,
                    })}
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}
