'use client'

import { useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'

type PairDisplayProps = {
  token: string
  expiresAt: string
  onDismiss: () => void
}

/**
 * One-time pairing material, shown once and kept in memory only: never
 * persisted, logged or placed in a URL. The material leaves the screen at
 * its expiry instant or when dismissed, whichever comes first.
 */
export function PairDisplay({ token, expiresAt, onDismiss }: PairDisplayProps) {
  const t = useTranslations('restaurant.customerDisplay')

  useEffect(() => {
    const deadline = Date.parse(expiresAt)
    // An expired or malformed window is never shown, not even for one frame.
    if (!Number.isFinite(deadline) || deadline <= Date.now()) {
      onDismiss()
      return
    }
    const timer = setTimeout(onDismiss, Math.min(deadline - Date.now(), 2147483647))
    return () => clearTimeout(timer)
  }, [expiresAt, onDismiss])

  return (
    <section
      data-slot="pairing"
      className="flex flex-col gap-2 rounded-xl border border-pp-border bg-pp-surface-2 p-4"
    >
      <h2 className="text-sm font-semibold text-pp-fg">{t('pairingCode')}</h2>
      <p className="break-all font-mono text-sm text-pp-fg">{token}</p>
      <p className="text-sm text-pp-fg-soft">{t('expiresAt', { time: expiresAt })}</p>
      <Button
        type="button"
        onClick={onDismiss}
        className="inline-flex min-h-11 w-fit items-center justify-center rounded-lg border border-pp-border px-4 text-sm font-medium text-pp-fg hover:bg-pp-surface-3"
      >
        {t('dismissPairing')}
      </Button>
    </section>
  )
}
