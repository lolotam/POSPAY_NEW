'use client'

import { useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { LocaleDateInput } from '@/components/ui/LocaleDateInput'
import { useFormatting } from '@/hooks/useFormatting'
import type { readPeriodFacts } from '@/lib/leave/period-facts'
import { branchLabel, button, primary, type Branch } from '../attendance/presentation'
import { card, errorKey, field, group, read, selected } from './shared'

type Report = Awaited<ReturnType<typeof readPeriodFacts>>
type Options = { employees: { id: string; fullName: string }[]; branches: Branch[] }

function Detail({ row, branch }: { row: Report['rows'][number]; branch?: Branch }) {
  const t = useTranslations('staff.leave')
  const attendance = useTranslations('staff.attendance.results')
  const locale = useLocale()
  const format = useFormatting()
  return <article className={card}>
    <header className={group}>
      <strong><bdi>{format.formatCivilDate(row.workingDate)}</bdi></strong>
      {branch && <bdi>{branchLabel(branch, locale)}</bdi>}
      <bdi>{row.zone}</bdi>
      {row.provisional && <strong>{t('provisional')}</strong>}
    </header>
    <div className={group}>
      <strong>{t(row.disposition === 'worked' ? 'periodWork' : row.disposition)}</strong>
      {row.state && row.state !== 'cancelled' && row.state !== 'missing' && <span>{attendance(row.state)}</span>}
      {row.leave && <span>{t(row.leave.state)} · {t(row.leave.paid ? 'paid' : 'unpaid')}</span>}
      {row.workedOnLeave && <strong>{t('workedOnLeave')}</strong>}
      {row.conflict && <span>{t('periodConflict')}</span>}
      {row.corrected && <span>{t('corrected')}</span>}
      {row.overtimeStatus && row.overtimeStatus !== 'covered' && <span>{t('overtime')} · {t(row.overtimeStatus)}</span>}
    </div>
    {!row.tombstone && <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {([['units', row.units], ['scheduled', row.scheduledMinutes], ['worked', row.workedMinutes],
      ['late', row.lateMinutes], ['early', row.earlyMinutes], ['proposed', row.proposedMinutes],
      ['accepted', row.approvedMinutes]] as const).map(([label, value]) =>
        <div key={label}><dt>{t(label)}</dt><dd className="font-semibold tabular-nums">{value ?? '—'}</dd></div>)}
    </dl>}
    {row.visits.map(v => <p key={v.kind + v.id}>
      <bdi>{format.formatCivilDate(v.start.localDate)} · {format.formatWallTime(v.start.localTime)}</bdi>
      {' – '}{v.end ? <bdi>{format.formatCivilDate(v.end.localDate)} · {format.formatWallTime(v.end.localTime)}</bdi> : '—'}
    </p>)}
  </article>
}

export function PeriodFacts({ employees, branches }: Options) {
  const t = useTranslations('staff.leave')
  const locale = useLocale()
  const format = useFormatting()
  const [today] = useState(() => new Intl.DateTimeFormat('sv-SE', { timeZone: format.context.timeZone }).format(format.context.referenceTime))
  const [filters, setFilters] = useState({ from: today.slice(0, 8) + '01', to: today, branchId: '', userId: employees[0]?.id ?? '' })
  const [search, setSearch] = useState('')
  const [cursor, setCursor] = useState('')
  const [report, setReport] = useState<Report>()
  const [error, setError] = useState<ReturnType<typeof errorKey>>()
  const validRange = Boolean(filters.from && filters.to && filters.from <= filters.to)
  const aggregate = useFormatting({ timeZone: report?.aggregateZone })
  useEffect(() => {
    if (!filters.userId || !validRange) return
    const controller = new AbortController()
    const { signal } = controller
    const params = new URLSearchParams({ from: filters.from, to: filters.to, userId: filters.userId })
    if (filters.branchId) params.set('branchId', filters.branchId)
    if (cursor) params.set('cursor', cursor)
    read<Report>('/api/leave/period?' + params, signal)
      .then(data => { if (!signal.aborted) setReport(data) })
      .catch(e => { if (!signal.aborted) setError(errorKey(e)) })
    return () => controller.abort()
  }, [filters, cursor, validRange])
  function change(values: Partial<typeof filters>, next = '') {
    const updated = { ...filters, ...values }
    const scopeChanged = updated.userId !== filters.userId || updated.branchId !== filters.branchId
    if (scopeChanged || (updated.from && updated.to && updated.from <= updated.to)) setReport(undefined)
    setError(undefined)
    setCursor(next)
    setFilters(updated)
  }
  const refresh = () => validRange ? change({}) : setError('invalid')
  const detail = (row: Report['rows'][number]) =>
    <Detail key={row.id} row={row} branch={branches.find(b => b.id === row.branchId)} />
  return <section className="mx-auto grid w-full max-w-4xl gap-4 p-3">
    <div className={group}>
      <h1 className="text-xl font-semibold">{t('period')}</h1>
      <Button className={primary} onClick={refresh}>{t('refresh')}</Button>
    </div>
    <div className="grid gap-3 sm:grid-cols-2">
      {(['from', 'to'] as const).map(k => <Field className="grid min-w-0 gap-1" key={k}>
        <FieldLabel>{t(k === 'from' ? 'start' : 'end')}</FieldLabel>
        <LocaleDateInput className={field} dir="ltr" value={filters[k]} onChange={value => change({ [k]: value })} />
      </Field>)}
    </div>
    <label>{t('periodSearch')}<Input className={field} value={search} onChange={e => setSearch(e.target.value)} /></label>
    <div className={group + ' max-h-48 overflow-y-auto'}>
      {employees.filter(e => e.id === filters.userId || e.fullName.toLowerCase().includes(search.trim().toLowerCase())).map(e =>
        <Button key={e.id} className={selected + ' break-all'} aria-pressed={filters.userId === e.id}
          onClick={() => change({ userId: e.id })}>{e.fullName}</Button>)}
    </div>
    <div className={group}>
      <Button className={selected} aria-pressed={!filters.branchId} onClick={() => change({ branchId: '' })}>{t('all')}</Button>
      {branches.map(b => <Button key={b.id} className={selected} aria-pressed={filters.branchId === b.id}
        onClick={() => change({ branchId: b.id })}>{branchLabel(b, locale)}</Button>)}
    </div>
    {error && <p role="alert">{t(error)}</p>}
    {!report && !error && (filters.userId
      ? validRange && <p>{t('loadingPeriod')}</p>
      : <p>{t('noFacts')}</p>)}
    {report && <>
      <p>{t('reportTime')} · <bdi>{aggregate.formatInstant(report.asOf)} · {report.aggregateZone}</bdi></p>
      <section className={card}>
        <h2 className="font-semibold">{t('periodTotals')}</h2>
        <p>{t('periodMinutes')}</p>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {([['units', report.totals.units], ['possible_absence', report.totals.possibleAbsences],
          ['scheduled', report.totals.scheduledMinutes], ['worked', report.totals.workedMinutes],
          ['accepted', report.totals.approvedMinutes]] as const).map(([label, value]) =>
            <div key={label}><dt>{t(label)}</dt><dd className="font-semibold">{value ?? '—'}</dd></div>)}
        </dl>
      </section>
      {!report.rows.length && !report.unresolved.length && <p>{t('noFacts')}</p>}
      {report.rows.map(detail)}
      {!!report.unresolved.length && <><h2>{t('unmatched')}</h2>{report.unresolved.map(detail)}</>}
      <div className={group}>
        {cursor && <Button className={button} onClick={refresh}>{t('refresh')}</Button>}
        {report.nextCursor && <Button className={button} onClick={() => change({}, report.nextCursor!)}>{t('next')}</Button>}
      </div>
    </>}
  </section>
}
