'use client'

import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { ShieldX } from 'lucide-react'

/**
 * The panel a person without the permission of the commission rules reads.
 *
 * The entry of the screen is hidden for that person (the sidebar filters on the
 * permission), so the panel is only shown when the address is typed directly.
 */
export function CommissionAccessDenied({ tenantSlug }: { tenantSlug: string }) {
  const t = useTranslations('commissions')

  return (
    <div
      role="alert"
      className="mx-auto flex max-w-lg flex-col items-center justify-center gap-4 rounded-[var(--pp-radius-lg)] border border-pp-border bg-pp-surface px-6 py-12 text-center shadow-[var(--pp-shadow-xs)]"
    >
      <div className="flex size-12 items-center justify-center rounded-full bg-pp-danger-soft text-pp-danger">
        <ShieldX className="size-6" aria-hidden="true" />
      </div>
      <h1 className="m-0 text-pp-lg font-semibold text-pp-fg">
        {t('common.accessDeniedTitle')}
      </h1>
      <p className="m-0 text-pp-sm text-pp-fg-muted">{t('common.accessDeniedDescription')}</p>
      <Button
        data-variant="secondary"
        className="inline-flex h-auto min-h-[44px] items-center justify-center gap-2 rounded-[var(--pp-radius-md)] border border-pp-border-strong bg-pp-surface px-4 py-2 text-pp-sm font-medium text-pp-fg transition-colors hover:bg-pp-surface-2"
        render={<Link href={`/c/${tenantSlug}/settings`} />}
      >
        {t('common.backToSettings')}
      </Button>
    </div>
  )
}
