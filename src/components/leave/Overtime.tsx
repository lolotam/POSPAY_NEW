'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { LocaleDateInput } from '@/components/ui/LocaleDateInput'
import { useLocale, useTranslations } from 'next-intl'
import { useFormatting } from '@/hooks/useFormatting'
import { branchLabel, button, primary, type Branch } from '../attendance/presentation'
import { card, errorKey, field, group, read, selected, useLeaveWrite } from './shared'

const states = ['pending', 'approved', 'partial', 'rejected', 'review', 'blocked', 'covered', 'without_shift', 'superseded'] as const
type Row = {
  id: string; occurrenceId: string | null; sourceRevision: string; userId?: string; employeeName?: string; workingDate: string
  state: typeof states[number]; branchId: string; corrected: boolean; protected: boolean; canDecide: boolean
  decisionId: string | null; scheduledUs: string | null; workedUs: string | null; gapsUs: string | null
  proposedMinutes: number | null; approvedMinutes: number | null
}
type Queue = { rows: Row[]; nextCursor?: string; branches: Branch[] }

function Decision({ row, action }: { row: Row; action: ReturnType<typeof useLeaveWrite> }) {
  const t = useTranslations('staff.leave')
  const [minutes, setMinutes] = useState('')
  const [reason, setReason] = useState('')
  const [replacement, setReplacement] = useState('')
  const disabled = action.disabled || !!row.decisionId && !replacement.trim()
  const amount = Number(minutes)
  const valid = Number.isInteger(amount) && amount > 0 && amount < (row.proposedMinutes ?? 0)
  const send = (choice: 'approve' | 'partial' | 'reject') =>
    action.write('/api/leave/overtime/' + row.occurrenceId + '/decision', {
      action: choice, sourceRevision: row.sourceRevision,
      ...(choice !== 'approve' && { reason: reason.trim() }),
      ...(choice === 'partial' && { minutes: amount }),
      ...(row.decisionId && { supersedesId: row.decisionId, replacementReason: replacement.trim() }),
    })
  return <>
    {row.decisionId && <label>{t('replacement')}<Input className={field} value={replacement}
      onChange={e => setReplacement(e.target.value)} /></label>}
    <div className="grid gap-3 sm:grid-cols-2">
      <label>{t('decisionReason')}<Input className={field} value={reason} onChange={e => setReason(e.target.value)} /></label>
      <label>{t('minutes')}<Input className={field} type="number" value={minutes} min={1}
        max={(row.proposedMinutes ?? 0) - 1} onChange={e => setMinutes(e.target.value)} /></label>
    </div>
    {minutes && !valid && <p>{t('invalidMinutes')}</p>}
    <div className={group}>
      <Button className={primary} disabled={disabled} onClick={() => send('approve')}>{t('approve')}</Button>
      <Button className={button} disabled={disabled || !valid || !reason.trim()} onClick={() => send('partial')}>{t('reduce')}</Button>
      <Button className={button} disabled={disabled || !reason.trim()} onClick={() => send('reject')}>{t('reject')}</Button>
    </div>
  </>
}

const minutesOf = (us: string | null) => us == null ? null : Number(BigInt(us) / BigInt(60000000))

export function Overtime({ personal = false }: { personal?: boolean }) {
  const t = useTranslations('staff.leave')
  const format = useFormatting()
  const locale = useLocale()
  const [today] = useState(() => new Intl.DateTimeFormat('sv-SE', { timeZone: format.context.timeZone }).format(format.context.referenceTime))
  const [filters, setFilters] = useState({ from: today.slice(0, 8) + '01', to: today, branchId: '', state: '' })
  const [queue, setQueue] = useState<Queue>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ReturnType<typeof errorKey>>()
  const active = useRef<AbortController | null>(null)
  const appliedRange = useRef<{ from: string; to: string } | null>(null)
  const load = useCallback(async (cursor = '', mode: 'auto' | 'manual' | 'afterWrite' = 'auto') => {
    active.current?.abort()
    const range = mode === 'afterWrite' ? appliedRange.current : filters
    if (!range?.from || !range.to) {
      setBusy(false)
      if (mode === 'afterWrite') setQueue(undefined)
      if (mode === 'manual') setError('invalid')
      return
    }
    if (range.from > range.to) {
      setBusy(false)
      if (mode === 'afterWrite') setQueue(undefined)
      if (mode === 'manual') setError('dateOrder')
      return
    }
    const controller = new AbortController()
    active.current = controller
    const { signal } = controller
    setBusy(true)
    setError(undefined)
    setQueue(undefined)
    const { from, to } = range
    const params = new URLSearchParams({ from, to })
    if (filters.state) params.set('state', filters.state)
    if (filters.branchId) params.set('branchId', filters.branchId)
    if (cursor) params.set('cursor', cursor)
    try {
      const result = await read<Queue>((personal ? '/api/my/leave/overtime?' : '/api/leave/overtime?') + params, signal)
      if (!signal.aborted) {
        appliedRange.current = { from, to }
        setQueue(result)
      }
    } catch (e) { if (!signal.aborted) setError(errorKey(e)) }
    finally { if (!signal.aborted) setBusy(false) }
  }, [filters, personal])
  useEffect(() => { void load(); return () => active.current?.abort() }, [load])
  const action = useLeaveWrite(() => load('', 'afterWrite'))
  function changeScope(key: 'branchId' | 'state', value: string) {
    if (filters[key] === value) return
    setQueue(undefined)
    setError(undefined)
    setFilters(current => ({ ...current, [key]: value }))
  }
  const duration = (n: number | null) => n == null ? '—' : t('duration', {
    hours: String(Math.floor(n / 60)), minutes: String(n % 60),
  })
  const rows = queue?.rows ?? []
  const firstProtectedRowIds = new Set<string>()
  if (!personal) {
    const seen = new Set<string>()
    for (const row of rows) {
      if (!row.protected) continue
      const employeeKey = row.userId ?? row.employeeName ?? row.id
      if (seen.has(employeeKey)) continue
      seen.add(employeeKey)
      firstProtectedRowIds.add(row.id)
    }
  }
  return <section className="mx-auto grid w-full max-w-4xl gap-4 p-3">
    <div className={group}><h2 className="text-xl font-semibold">{t('overtime')}</h2>
      <Button className={button} disabled={busy || action.disabled} onClick={() => load('', 'manual')}>{t('refresh')}</Button></div>
    <div className="grid gap-3 sm:grid-cols-2">
      {(['from','to'] as const).map(k => <Field className="grid min-w-0 gap-1" disabled={action.disabled} key={k}>
        <FieldLabel>{t(k === 'from' ? 'start' : 'end')}</FieldLabel>
        <LocaleDateInput className={field} disabled={action.disabled} value={filters[k]}
          onChange={value => { setError(undefined); setFilters(current => ({ ...current, [k]: value })) }} />
      </Field>)}
    </div>
    {!personal && <div className={group}>{(['', ...states] as const).filter(s => s !== 'without_shift').map(s =>
      <Button key={s} className={selected} aria-pressed={filters.state === s} disabled={action.disabled}
        onClick={() => changeScope('state', s)}>{t(s || 'all')}</Button>)}</div>}
    {queue?.branches && <div className={group}>{queue.branches.map(b =>
      <Button key={b.id} className={selected} aria-pressed={filters.branchId === b.id} disabled={action.disabled}
        onClick={() => changeScope('branchId', filters.branchId === b.id ? '' : b.id)}>{branchLabel(b, locale)}</Button>)}</div>}
    {action.status}
    {busy && <p>{t('loading')}</p>}
    {error && <p role="alert">{t(error)}</p>}
    {queue?.rows.length === 0 && <p>{t('noOvertime')}</p>}
    {personal && rows.some(row => row.protected) && <p>{t('periodProtected')}</p>}
    {rows.map(row => {
      const branch = queue?.branches?.find(b => b.id === row.branchId)
      const values = { scheduled: minutesOf(row.scheduledUs), worked: minutesOf(row.workedUs), gaps: minutesOf(row.gapsUs),
        proposed: row.proposedMinutes, accepted: row.approvedMinutes }
      return <article key={row.id} className={card}>
        <strong>{row.employeeName} {branch && branchLabel(branch, locale)} · {format.formatCivilDate(row.workingDate)}</strong>
        <p>{t(row.state)} {row.corrected && t('corrected')}</p>
        {!personal && firstProtectedRowIds.has(row.id) && <p>{t('periodProtected')}</p>}
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {(Object.keys(values) as (keyof typeof values)[]).map(k => <div key={k}>
            <dt>{t(k)}</dt><dd className="font-semibold tabular-nums">{duration(values[k])}</dd>
          </div>)}
        </dl>
        {!personal && row.canDecide && <Decision row={row} action={action} />}
      </article>
    })}
    {queue?.nextCursor && <Button className={button} disabled={action.disabled} onClick={() => load(queue.nextCursor)}>{t('next')}</Button>}
  </section>
}
