'use client'

import { Button } from '@ui-sdk/react/button'
import { useTranslations } from 'next-intl'
import type { AudioStatus } from '@/hooks/useCustomerDisplayAudio'

const buttonClass =
  'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-pp-border px-4 text-sm font-medium text-pp-fg hover:bg-pp-surface-3 disabled:pointer-events-none disabled:opacity-50'

export function AudioSetup({
  status,
  onEnable,
  onTest,
}: {
  status: AudioStatus
  onEnable: () => Promise<boolean>
  onTest: () => Promise<boolean>
}) {
  const t = useTranslations('restaurant.customerDisplay')

  if (status !== 'enabled') {
    return (
      <div className="flex flex-col items-center gap-2">
        <Button
          type="button"
          className={buttonClass}
          onClick={() => {
            void onEnable()
          }}
        >
          {t('guest.audioEnable')}
        </Button>
        {status === 'blocked' ? (
          <p role="alert" className="text-sm text-pp-fg-soft">
            {t('guest.audioBlocked')}
          </p>
        ) : null}
        {status === 'failed' ? (
          <p role="alert" className="text-sm text-pp-danger">
            {t('guest.audioFailed')}
          </p>
        ) : null}
      </div>
    )
  }

  return (
    <div className="flex flex-col items-center gap-2">
      <span role="status" className="text-sm text-pp-success">
        {t('guest.audioEnabled')}
      </span>
      <Button
        type="button"
        className={buttonClass}
        onClick={() => {
          void onTest()
        }}
      >
        {t('guest.audioTest')}
      </Button>
    </div>
  )
}
