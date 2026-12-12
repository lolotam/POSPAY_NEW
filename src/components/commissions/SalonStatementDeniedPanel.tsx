'use client'

import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { ShieldX } from 'lucide-react'

// Station 4.6: the panel a person without the permission of a destination of
// the station reads. It names the corrective action and never claims that an
// action succeeded (FR-047).

export type SalonStatementSurface = 'management' | 'settlement'

export function SalonStatementDeniedPanel({ surface }: { surface: SalonStatementSurface }) {
  const t = useTranslations('commissions')
  const params = useParams<{ slug?: string }>()
  const settlement = surface === 'settlement'

  const title = settlement
    ? t('salonStatements.settlement.denied.title')
    : t('salonStatements.denied.title')
  const description = settlement
    ? t('salonStatements.settlement.denied.description')
    : t('salonStatements.denied.description')
  const backHref = '/c/' + (params.slug ?? '') + (settlement ? '/accounting' : '/settings')
  const backLabel = settlement ? t('common.backToAccounting') : t('common.backToSettings')

  return (
    <div
      role="alert"
      className="mx-auto flex max-w-lg flex-col items-center justify-center gap-4 rounded-[var(--pp-radius-lg)] border border-pp-border bg-pp-surface px-6 py-12 text-center shadow-[var(--pp-shadow-xs)]"
    >
      <div className="flex size-12 items-center justify-center rounded-full bg-pp-danger-soft text-pp-danger">
        <ShieldX className="size-6" aria-hidden="true" />
      </div>
      <h1 className="m-0 text-pp-lg font-semibold text-pp-fg">{title}</h1>
      <p className="m-0 text-pp-sm text-pp-fg-muted">{description}</p>
      <Button
        data-variant="secondary"
        className="inline-flex h-auto min-h-[44px] min-w-[44px] items-center justify-center gap-2 rounded-[var(--pp-radius-md)] border border-pp-border-strong bg-pp-surface px-4 py-2 text-pp-sm font-medium text-pp-fg transition-colors hover:bg-pp-surface-2"
        render={<Link href={backHref} />}
      >
        {backLabel}
      </Button>
    </div>
  )
}
