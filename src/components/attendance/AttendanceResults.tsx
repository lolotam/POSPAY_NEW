'use client'

import { useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { LocaleDateInput } from '@/components/ui/LocaleDateInput'
import { useFormatting } from '@/hooks/useFormatting'
import { attendanceLimits, isAttendanceLimit } from '@/lib/attendance/limits'
import type { Assignment, projectResults } from '@/lib/attendance/results'
import { branchLabel, button, limitKeys, primary, type AttendanceKey, type Branch } from './presentation'

type Row = ReturnType<typeof projectResults>[number] & {
  branch: Branch; employeeName?: string; leaveCovered: boolean; workedOnLeave: boolean
}
type Report = {
  rows: Row[]
  aggregateZone: string
  asOf: string
  branches: Branch[]
  employees?: { id: string; fullName: string }[]
  nextCursor: string | null
}
type Filters = { from: string; to: string; branchId?: string; userId?: string; cursor?: string }
const choice = button + ' break-words aria-pressed:bg-teal-800 aria-pressed:text-white'

/** The date filters of the roster, mapped to their keys under `staff.attendance`. */
const dateFilters = { from: 'roster.from', to: 'roster.to' } as const satisfies Record<'from' | 'to', AttendanceKey>

function LocalTime({ point }: { point: Assignment['start'] }) {
  const format = useFormatting()
  const minutes = Math.abs(point.offsetMinutes)
  const offset = (point.offsetMinutes < 0 ? '-' : '+') + String(Math.floor(minutes / 60)).padStart(2, '0') +
    ':' + String(minutes % 60).padStart(2, '0')
  return <bdi>{format.formatCivilDate(point.localDate)} · {format.formatWallTime(point.localTime, { seconds: true })}
    {' · '}{point.timeZone} UTC{offset}</bdi>
}

function Result({ row, manager }: { row: Row; manager: boolean }) {
  const t = useTranslations('staff.attendance.results')
  const locale = useLocale()
  const format = useFormatting()
  const provisional = ['upcoming', 'in_progress', 'incomplete'].includes(row.state)
  return <article className="grid min-w-0 gap-4 rounded-xl border p-4 break-words">
    <header className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <h2 className="text-lg font-semibold">{manager && <bdi>{row.employeeName} · </bdi>}
          <bdi>{format.formatCivilDate(row.workingDate)}</bdi></h2>
        <p>{branchLabel(row.branch, locale)} · <bdi>{row.zone}</bdi></p>
      </div>
      <div className="grid gap-1">
        <strong>{t(row.leaveCovered && row.state === 'missing' ? 'leaveCovered' : row.state)}</strong>
        {row.workedOnLeave && <strong>{t('workedOnLeave')}</strong>}
        {row.leaveCovered && row.state !== 'missing' && <span>{t('leaveCovered')}</span>}
        {row.corrected && <p>{t('corrected')}</p>}
        {provisional && <p>{t('provisional')}</p>}
        {row.state === 'in_progress' && <p className="text-sm">{t('latenessHint')}</p>}
      </div>
    </header>
    <dl className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-3 text-slate-900 sm:grid-cols-4">
      {(['worked', 'late', 'early', 'grace'] as const).map(key =>
        <div key={key}><dt className="text-sm">{t(key)}</dt>
          <dd className="text-lg font-semibold tabular-nums">{row[`${key}Minutes`] ?? '—'}</dd>
        </div>)}
    </dl>
    <div className="grid gap-4 text-sm lg:grid-cols-2">
      {row.start && row.end && <section className="min-w-0">
        <h3 className="font-semibold">{t('scheduled')} · <bdi>{row.name}</bdi></h3>
        <p>{t('start')} · <LocalTime point={row.start} /></p>
        <p>{t('end')} · <LocalTime point={row.end} /></p>
      </section>}
      {row.visits.length > 0 && <section className="min-w-0">
        <h3 className="font-semibold">{t('visits')}</h3>
        <ol className="grid gap-2">{row.visits.map(visit => <li key={visit.kind + visit.id}>
          {visit.kind === 'visit' && <strong>{t('adjustment')}</strong>}
          {(['start', 'end'] as const).map(side => {
            const point = visit[side]
            return <p key={side}>{t(side)} · {point ? <>
              <LocalTime point={point} /> · {t(point.check ?? 'unknown')}
            </> : t('pending')}</p>
          })}
        </li>)}</ol>
      </section>}
    </div>
  </article>
}

export function AttendanceResults({ manager }: { manager: boolean }) {
  const common = useTranslations('staff.attendance')
  const t = useTranslations('staff.attendance.results')
  const locale = useLocale()
  const [report, setReport] = useState<Report>()
  const format = useFormatting({ timeZone: report?.aggregateZone })
  const [filters, setFilters] = useState<Filters>(() => {
    const to = new Intl.DateTimeFormat('sv-SE', { timeZone: format.context.timeZone }).format(format.context.referenceTime)
    return { from: new Date(Date.parse(to) - 6 * 86400000).toISOString().slice(0, 10), to }
  })
  const [error, setError] = useState<'access' | 'invalid' | 'unavailable' | keyof typeof attendanceLimits>()
  const validRange = Boolean(filters.from && filters.to && filters.from <= filters.to)
  function change(next: Partial<Filters>) {
    const updated = { ...filters, cursor: undefined, ...next }
    const scopeChanged = updated.userId !== filters.userId || updated.branchId !== filters.branchId
    if (scopeChanged || (updated.from && updated.to && updated.from <= updated.to)) setReport(undefined)
    setError(undefined)
    setFilters(updated)
  }
  useEffect(() => {
    if (!validRange) return
    const controller = new AbortController()
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value)
    const url = manager ? '/api/attendance/results?' : '/api/my/attendance/results?'
    async function load() {
      try {
        const response = await fetch(url + params, { cache: 'no-store', signal: controller.signal })
        if (controller.signal.aborted) return
        if (!response.ok) {
          const code = response.status === 400 ? (await response.json()).code : undefined
          if (controller.signal.aborted) return
          setError(isAttendanceLimit(code) ? code :
            response.status === 400 && !filters.cursor ? 'invalid' : response.status >= 500 ? 'unavailable' : 'access')
          return
        }
        const data = await response.json()
        if (!controller.signal.aborted) setReport(data)
      } catch {
        if (!controller.signal.aborted) setError('unavailable')
      }
    }
    void load()
    return () => controller.abort()
  }, [filters, manager, validRange])

  return <section className="mx-auto grid w-full min-w-0 max-w-5xl gap-4 p-3">
    <h1 className="text-2xl font-semibold">{t(manager ? 'manage' : 'mine')}</h1>
    <div className="grid min-w-0 items-end gap-2 sm:grid-cols-3">
      {(['from', 'to'] as const).map(key => <Field className="grid min-w-0 gap-1" key={key}>
        <FieldLabel>{common(dateFilters[key])}</FieldLabel>
        <LocaleDateInput dir="ltr" className={button + ' w-full'}
          value={filters[key]} onChange={value => change({ [key]: value })} />
      </Field>)}
      <Button className={primary} onClick={() => validRange ? change({}) : setError('invalid')}>{t('refresh')}</Button>
    </div>
    {error && <p role="alert">{isAttendanceLimit(error) ? common(limitKeys[error], { limit: attendanceLimits[error] })
      : error === 'access' ? common('access') : t(error)}</p>}
    {!report && !error && validRange && <p role="status">{common('loading')}</p>}
    {(report || filters.branchId) && <div className="flex flex-wrap gap-2">
      <Button className={choice} aria-pressed={!filters.branchId}
        onClick={() => change({ branchId: undefined, userId: undefined })}>{t('allBranches')}</Button>
      {report?.branches.map(b => <Button key={b.id} className={choice} aria-pressed={filters.branchId === b.id}
        onClick={() => change({ branchId: b.id, userId: undefined })}>{branchLabel(b, locale)}</Button>)}
    </div>}
    {manager && (report || filters.userId) && <div className="flex flex-wrap gap-2">
      <Button className={choice} aria-pressed={!filters.userId}
        onClick={() => change({ userId: undefined })}>{t('allEmployees')}</Button>
      {report?.employees?.map(e => <Button key={e.id} className={choice} aria-pressed={filters.userId === e.id}
        onClick={() => change({ userId: e.id })}>{e.fullName}</Button>)}
    </div>}
    {report && <>
      <p>{t('asOf')} · <bdi>{format.formatInstant(report.asOf)} · {report.aggregateZone}</bdi></p>
      {!report.rows.length && <p>{t('empty')}</p>}
      {report.rows.map(row => <Result key={row.id} row={row} manager={manager} />)}
      <div className="flex flex-wrap gap-2">
        {filters.cursor && <Button className={button} onClick={() => change({})}>{t('first')}</Button>}
        {report.nextCursor && <Button className={button} onClick={() => change({ cursor: report.nextCursor! })}>
          {common('roster.next')}
        </Button>}
      </div>
    </>}
  </section>
}
