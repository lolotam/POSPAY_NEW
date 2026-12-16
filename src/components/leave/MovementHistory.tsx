'use client'

import { Button } from '@ui-sdk/react/button'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { group, selected } from './shared'

export type Movement = {
  id: string; kind: 'adjust' | 'credit' | 'debit'; reason?: string; deltaDays: number; recordedAt: string
  calendarYear: number; daysReturned: number; balanceBefore: number; balanceAfter: number
}

export function MovementHistory({ rows }: { rows: Movement[] }) {
  const t = useTranslations('staff.leave')
  const [filter, setFilter] = useState('all')
  if (!rows.length) return null
  return <section className="grid w-full gap-2">
    <div className={group}>{(['all', 'adjust', 'debit', 'credit'] as const).map(kind =>
      <Button key={kind} className={selected} aria-pressed={filter === kind} onClick={() => setFilter(kind)}>
        {t(kind === 'adjust' ? 'adjustments' : kind === 'credit' ? 'credits' : kind)}
      </Button>)}</div>
    {rows.filter(row => filter === 'all' || row.kind === filter).map(row =>
      <div className="border-s-2 ps-3" key={row.id}>
        <time dir="ltr">{row.recordedAt?.slice(0, 10)}</time>
        <p>{row.kind === 'credit' ? t('history.cancellationCredit', {
          daysReturned: String(row.daysReturned), calendarYear: String(row.calendarYear),
          balanceBefore: String(row.balanceBefore), balanceAfter: String(row.balanceAfter),
        }) : <>{t(row.kind === 'debit' ? 'debit' : 'adjustments')} · <bdi>{row.deltaDays}</bdi> {row.reason}</>}</p>
      </div>)}
  </section>
}
