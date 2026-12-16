'use client'

import { useTranslations } from 'next-intl'
import { useState, useEffect, useCallback } from 'react'
import { Clock, AlertTriangle } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { Button } from '@ui-sdk/react/button'
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogTitle,
} from '@ui-sdk/react/dialog'
import { cn } from '@/lib/utils'

const SESSION_TIMEOUT_MS = 15 * 60 * 1000 // 15 minutes
const WARNING_THRESHOLD_MS = 2 * 60 * 1000 // Warn at 2 minutes remaining

export interface AdminSessionTimerProps {
  /** `inverse` keeps the chip of the legacy dark header. */
  tone?: 'default' | 'inverse'
}

export function AdminSessionTimer({ tone = 'default' }: AdminSessionTimerProps) {
  const t = useTranslations('auth')
  const router = useRouter()
  const [timeRemaining, setTimeRemaining] = useState(SESSION_TIMEOUT_MS)
  const [lastActivity, setLastActivity] = useState(() => Date.now())
  const [showWarning, setShowWarning] = useState(false)

  // Reset timer on user activity
  const resetTimer = useCallback(() => {
    setLastActivity(Date.now())
    setShowWarning(false)
  }, [])

  // Track user activity
  useEffect(() => {
    // `pointerdown` is here because a ui-sdk modal layer cancels the outside press that would
    // otherwise arrive as `mousedown`, and dismissing a dialog is activity too.
    const events = ['mousedown', 'pointerdown', 'keydown', 'scroll', 'touchstart']

    events.forEach(event => {
      window.addEventListener(event, resetTimer, { passive: true })
    })

    return () => {
      events.forEach(event => {
        window.removeEventListener(event, resetTimer)
      })
    }
  }, [resetTimer])

  // Update countdown
  useEffect(() => {
    const interval = setInterval(() => {
      const elapsed = Date.now() - lastActivity
      const remaining = Math.max(0, SESSION_TIMEOUT_MS - elapsed)
      setTimeRemaining(remaining)

      // Show warning when 2 minutes remaining
      if (remaining <= WARNING_THRESHOLD_MS && remaining > 0) {
        setShowWarning(true)
      }

      // Auto-logout when session expires
      if (remaining <= 0) {
        router.push('/sys-control/login?session=expired')
      }
    }, 1000)

    return () => clearInterval(interval)
  }, [lastActivity, router])

  const formatTime = (ms: number) => {
    const minutes = Math.floor(ms / 60000)
    const seconds = Math.floor((ms % 60000) / 1000)
    return `${minutes}:${seconds.toString().padStart(2, '0')}`
  }

  const isWarning = timeRemaining <= WARNING_THRESHOLD_MS

  const chipClass = cn(
    'flex items-center gap-[6px] rounded-pp-sm px-[8px] py-[4px] text-pp-xs font-medium tabular-nums',
    tone === 'inverse'
      ? isWarning
        ? 'bg-red-500/20 text-red-300'
        : 'bg-gray-700 text-gray-400'
      : isWarning
        ? 'bg-pp-danger-soft text-pp-danger'
        : 'bg-pp-surface-2 text-pp-fg-muted',
  )

  return (
    <div className="flex items-center gap-2">
      <div className={chipClass} role="timer" aria-label={t('adminSessionTimer.timeRemaining')}>
        {isWarning ? (
          <AlertTriangle aria-hidden="true" className="size-[12px]" />
        ) : (
          <Clock aria-hidden="true" className="size-[12px]" />
        )}
        <span>{formatTime(timeRemaining)}</span>
      </div>

      {/* Warning Modal */}
      {/* Rendered into <body>: the shell marks its content `inert` while the tablet overlay is
          open, and a dialog rendered in place would inherit that and be unusable. */}
      <Dialog
        container={typeof document === 'undefined' ? null : document.body}
        open={showWarning}
        onOpenChange={(open) => {
          // Any dismissal keeps the session alive.
          if (!open) resetTimer()
        }}
      >
        <DialogBackdrop className="bg-[color:var(--pp-overlay)]" />
        <DialogContent className="max-w-sm bg-pp-surface text-pp-fg">
          <div className="flex items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-pp-danger-soft text-pp-danger">
              <AlertTriangle aria-hidden="true" className="size-5" />
            </div>
            <div>
              <DialogTitle className="text-pp-lg text-pp-fg">{t('adminSessionTimer.expiring')}</DialogTitle>
              <p className="text-pp-sm text-pp-fg-muted">
                {t('adminSessionTimer.remaining', { time: formatTime(timeRemaining) })}
              </p>
            </div>
          </div>
          <p className="text-pp-sm text-pp-fg-soft">
            {t('adminSessionTimer.inactivity')}
          </p>
          <Button
            type="button"
            data-variant="primary"
            onClick={resetTimer}
            className="w-full justify-center"
          >
            {t('adminSessionTimer.stay')}
          </Button>
        </DialogContent>
      </Dialog>
    </div>
  )
}
