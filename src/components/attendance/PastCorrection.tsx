'use client'

import { useEffect, useRef, useState } from 'react'
import { Button } from '@ui-sdk/react/button'
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { Textarea } from '@ui-sdk/react/textarea'
import { useLocale, useTranslations } from 'next-intl'
import { useFormatting } from '@/hooks/useFormatting'
import { MAX_CORRECTION_REASON_LENGTH } from '@/lib/attendance/limits'
import { wallInstants } from './AttendanceManagerCorrection'
import { branchLabel, button, primary, type Branch } from './presentation'
import { postAttendance, submission, type Submission } from './submission'

const url = '/api/attendance/past-corrections'
const option = button + ' max-w-full break-words aria-pressed:bg-teal-800 aria-pressed:text-white'
const panel = 'grid min-w-0 gap-3 rounded-xl border p-4'
type Kind = 'clock_in' | 'clock_out' | 'visit'
type Entry = { id: string; kind: Kind; effectiveDate: string; effectiveTime: string; effectiveZone: string;
  endDate?: string; endTime?: string; recordedAt: string; reason: string }
type Options = {
  branches?: Branch[]; employees: { id: string; fullName: string }[]; expectedAttendanceId: string | null
  businessDate: string; earliestDate: string | null; timeZone: string; history: Entry[]; nextCursor?: string
}
type State = 'upcoming' | 'in_progress' | 'incomplete' | 'missing' | 'complete' | 'without_shift' | 'review' | 'cancelled'
type Fact = { id: string; workingDate: string; state: State; workedMinutes: number | null;
  lateMinutes: number | null; earlyMinutes: number | null }
type Preview = { beforeResults: Fact[]; afterResults: Fact[]; previewRevision: string }
const errors = {
  PERIOD_PROTECTED: 'roster.protected', ATTENDANCE_CONFLICT: 'past.collision', STALE_PREVIEW: 'past.stale',
  LOOKBACK_REQUIRED: 'past.disabled', OUTSIDE_LOOKBACK: 'past.range', INVALID_OFFSET: 'roster.offsetError',
  WINDOW_ALREADY_USED: 'usedManual', RATE_LIMITED: 'roster.limit', INVALID_CHRONOLOGY: 'chronology',
  IDEMPOTENCY_CONFLICT: 'conflict', INVALID_REQUEST: 'roster.invalid',
} as const
type Problem = typeof errors[keyof typeof errors] | 'access' | 'offlineCorrection' | 'service' | 'forbidden'

function times(value: string, zone: string) {
  if (!value) return []
  const [date, time] = value.split('T')
  const wall = Date.parse(value + ':00Z')
  return wallInstants(date, time, zone).map(instant => {
    const delta = (wall - Date.parse(instant)) / 60000
    const offset = (delta < 0 ? '-' : '+') + String(Math.floor(Math.abs(delta) / 60)).padStart(2, '0') +
      ':' + String(Math.abs(delta) % 60).padStart(2, '0')
    return value + ':00' + offset
  })
}

function EffectiveTime({ label, options, onChange }: {
  label: string; options: Options; onChange: (instant: string) => void
}) {
  const t = useTranslations('staff.attendance')
  const [value, setValue] = useState('')
  const [choice, choose] = useState('')
  const candidates = times(value, options.timeZone)
  return <div className="grid min-w-0 gap-2">
    <Field className="grid min-w-0 gap-1">
      <FieldLabel>{label}</FieldLabel>
      <Input aria-label={label} type="datetime-local" dir="ltr" className={button + ' w-full min-w-0'}
        min={options.earliestDate + 'T00:00'} value={value} onValueChange={next => {
          setValue(next)
          choose('')
          const instants = times(next, options.timeZone)
          onChange(instants.length === 1 ? instants[0] : '')
        }} />
    </Field>
    {value && !candidates.length && <p>{t('invalidTime')}</p>}
    {candidates.length > 1 && <div className="flex flex-wrap gap-2">
      <p>{t('ambiguous')}</p>
      {candidates.map(item => <Button className={option} key={item} aria-pressed={choice === item}
        onClick={() => { choose(item); onChange(item) }}><bdi>UTC{item.slice(-6)}</bdi></Button>)}
    </div>}
  </div>
}

function Impact({ title, facts }: { title: string; facts: Fact[] }) {
  const t = useTranslations('staff.attendance')
  const format = useFormatting()
  return <section className={panel}>
    <h3 className="font-semibold">{title}</h3>
    {!facts.length && <p>{t('past.none')}</p>}
    {facts.map(f => <div key={f.id} className="grid gap-1">
      <strong><bdi>{format.formatCivilDate(f.workingDate)}</bdi> · {t(`results.${f.state}`)}</strong>
      <p>{t('results.worked')} · {f.workedMinutes ?? '—'}</p>
      <p>{t('results.late')} · {f.lateMinutes ?? '—'}</p>
      <p>{t('results.early')} · {f.earlyMinutes ?? '—'}</p>
    </div>)}
  </section>
}

export function PastCorrection() {
  const t = useTranslations('staff.attendance')
  const locale = useLocale()
  const [branches, setBranches] = useState<Branch[]>()
  const [branchId, branch] = useState('')
  const [userId, employee] = useState('')
  const [options, setOptions] = useState<Options>()
  const [cursor, page] = useState('')
  const [revision, reload] = useState(0)
  const [kind, select] = useState<Kind>()
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [reason, setReason] = useState('')
  const [preview, setPreview] = useState<Preview>()
  const [pending, setPending] = useState<Submission>()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<Problem | ''>('')
  const [message, setMessage] = useState<'success' | 'recovered' | ''>('')
  const writer = useRef<AbortController | null>(null)
  const format = useFormatting({ timeZone: options?.timeZone })
  useEffect(() => () => writer.current?.abort(), [])

  useEffect(() => {
    const controller = new AbortController()
    const query = new URLSearchParams({ branchId, ...(userId && { userId }), ...(cursor && { cursor }) })
    async function read() {
      const response = await fetch(branchId ? url + '?' + query : url, { signal: controller.signal, cache: 'no-store' })
      const data = await response.json()
      if (controller.signal.aborted) return
      if (!response.ok) {
        setOptions(undefined)
        setProblem(response.status >= 500 ? 'service' : 'access')
        if ([401, 403, 404].includes(response.status)) setPending(undefined)
      } else if (branchId) setOptions(data)
      else setBranches(data.branches)
    }
    read().catch(() => { if (!controller.signal.aborted) setProblem('service') })
    return () => controller.abort()
  }, [branchId, userId, revision, cursor])

  function reset(next?: Kind) {
    select(next)
    setReason('')
    setStart('')
    setEnd('')
    setPreview(undefined)
    setProblem('')
    setMessage('')
  }
  function refresh() {
    setOptions(undefined)
    page('')
    reload(r => r + 1)
  }
  function invalidate() {
    setPreview(undefined)
    setProblem('')
  }
  const body = { branchId, userId, kind, reason: reason.trim(),
    ...(kind === 'visit' ? { startAt: start, endAt: end } : { occurredAt: start }),
    ...(kind === 'clock_out' && { expectedAttendanceId: options?.expectedAttendanceId }) }

  async function send(request?: Submission) {
    if (busy) return
    if (!navigator.onLine) { setProblem('offlineCorrection'); return }
    const controller = new AbortController()
    writer.current = controller
    setBusy(true)
    setProblem('')
    try {
      const { response, data, replay } = await postAttendance(request ? url : url + '/preview',
        request ?? submission(body), controller.signal)
      if (controller.signal.aborted) return
      setPending(undefined)
      if (!response.ok) {
        setPreview(undefined)
        if ([401, 403, 404].includes(response.status)) {
          reset()
          setOptions(undefined)
        }
        setProblem(errors[data.code as keyof typeof errors] ?? 'forbidden')
      } else if (request) {
        reset()
        setMessage(replay ? 'recovered' : 'success')
        refresh()
      } else setPreview(data)
    } catch {
      if (controller.signal.aborted) return
      if (request) {
        reset()
        setPending(request)
        refresh()
      } else setProblem('service')
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  const locked = busy || !!pending
  const valid = !!reason.trim() && Array.from(reason.trim()).length <= MAX_CORRECTION_REASON_LENGTH &&
    !!start && (kind !== 'visit' || !!end)
  return <section className="mx-auto grid max-w-3xl gap-4 break-words p-3 text-start">
    <h1 className="text-2xl font-semibold">{t('pastGrant')}</h1>
    {problem && <p role="alert">{t(problem)}</p>}
    {message && <p role="status">{t(message)}</p>}
    {pending && <div className={panel}>
      <p role="status">{t('past.uncertain')}</p>
      <Button className={primary} disabled={busy} onClick={() => send(pending)}>{t('past.retry')}</Button>
    </div>}
    <fieldset disabled={locked} className="flex min-w-0 flex-wrap gap-2">
      <legend>{t('chooseBranch')}</legend>
      {!branches && !problem && t('loading')}
      {branches?.length === 0 && t('empty')}
      {branches?.map(b => <Button key={b.id} className={option} aria-pressed={b.id === branchId}
        onClick={() => { reset(); branch(b.id); employee(''); refresh() }}>{branchLabel(b, locale)}</Button>)}
    </fieldset>
    {options && <fieldset disabled={locked} className="flex min-w-0 flex-wrap gap-2">
      <legend>{t('chooseEmployee')}</legend>
      {!options.employees.length && t('noEmployees')}
      {options.employees.map(p => <Button className={option} key={p.id} aria-pressed={userId === p.id}
        onClick={() => { reset(); employee(p.id); refresh() }}>{p.fullName}</Button>)}
    </fieldset>}
    {branchId && !options && !problem && <p>{t('loading')}</p>}
    {(branchId || problem) && <Button disabled={busy} className={button} onClick={() => {
      reset(); refresh()
    }}>{t('refreshSelection')}</Button>}
    {userId && options && <>
      <p><bdi>{options.timeZone}</bdi> · {options.earliestDate ? t('past.bounds', {
        first: format.formatCivilDate(options.earliestDate), today: format.formatCivilDate(options.businessDate),
      }) : t('past.disabled')}</p>
      {options.earliestDate && <fieldset disabled={locked} className={panel}>
        <div className="flex flex-wrap gap-2">
          {([options.expectedAttendanceId ? 'clock_out' : 'clock_in', 'visit'] as const).map(value =>
            <Button key={value} className={option} aria-pressed={kind === value}
              onClick={() => { if (value !== kind) reset(value) }}>{t(`past.${value}`)}</Button>)}
        </div>
        {kind && <>
          <EffectiveTime key={kind} label={t(kind === 'visit' ? 'roster.start' : 'effective')} options={options}
            onChange={value => { invalidate(); setStart(value) }} />
          {kind === 'visit' && <EffectiveTime label={t('roster.end')} options={options}
            onChange={value => { invalidate(); setEnd(value) }} />}
          <Field className="grid gap-1">
            <FieldLabel>{t('reason')}</FieldLabel>
            <Textarea aria-label={t('reason')} className={button + ' w-full'} value={reason} dir="auto"
              onValueChange={next => { invalidate(); setReason(next) }} />
            <FieldDescription>{t('reasonLimit')} {t('past.privacy')}</FieldDescription>
          </Field>
          {!preview ? <Button className={primary} disabled={!valid || locked} onClick={() => send()}>
            {t('roster.preview')}</Button> : <>
            <div className="grid gap-2 md:grid-cols-2">
              <Impact title={t('past.before')} facts={preview.beforeResults} />
              <Impact title={t('past.after')} facts={preview.afterResults} />
            </div>
            <Button className={primary} disabled={locked} data-agent-confirm={t('confirmCorrection')}
              onClick={() => send(submission({ ...body, previewRevision: preview.previewRevision }))}>
              {t('confirmCorrection')}</Button>
          </>}
        </>}
      </fieldset>}
      <section className={panel}>
        <h2 className="font-semibold">{t('past.history')}</h2>
        {!options.history.length && t('past.none')}
        {options.history.map(entry => <article key={entry.id} className="grid gap-1 border-t py-2">
          <strong>{t(`past.${entry.kind}`)} · <bdi>{entry.effectiveZone}</bdi></strong>
          <p><bdi>{format.formatCivilDate(entry.effectiveDate)} · {format.formatWallTime(entry.effectiveTime)}</bdi>
            {entry.endDate && entry.endTime && <> – <bdi>{format.formatCivilDate(entry.endDate)} · {format.formatWallTime(entry.endTime)}</bdi></>}
          </p>
          <p>{t('recorded')} · <bdi>{format.formatInstant(entry.recordedAt)}</bdi></p>
          <p>{t('reason')} · <bdi>{entry.reason}</bdi></p>
        </article>)}
        {options.nextCursor && <Button disabled={locked} className={button}
          onClick={() => { reset(); page(options.nextCursor!); setOptions(undefined) }}>{t('roster.next')}</Button>}
      </section>
    </>}
  </section>
}
