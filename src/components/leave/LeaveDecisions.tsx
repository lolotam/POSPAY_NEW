'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { LocaleDateInput } from '@/components/ui/LocaleDateInput'
import { useLocale, useTranslations } from 'next-intl'
import { useFormatting } from '@/hooks/useFormatting'
import { branchLabel, button, primary, type Branch } from '../attendance/presentation'
import { card, field, group, errorKey, Projection, read, selected, useLeaveWrite, type Item, type Slice } from './shared'

const url = '/api/leave/requests'
type Row = Omit<Item, 'slices'> & { userId: string; employeeName: string; decisionBranchId: string; conflict?: string; slices: Slice[] }
type Queue = { branches: Branch[]; requests: Row[]; nextCursor?: string; total: number }
type Detail = { dates: (string | { day: string })[]; events?: { state: Item['state']; version: number; reason?: string }[] }
const states = ['all', 'pending', 'approved', 'rejected', 'cancelled', 'withdrawn'] as const

export function LeaveDecisions() {
  const t = useTranslations('staff.leave')
  const locale = useLocale()
  const format = useFormatting()
  const [data, setData] = useState<Queue>()
  const [detail, setDetail] = useState<{ id: string; item: Detail }>()
  const [filters, setFilters] = useState({
    from: '' as string | null, to: '' as string | null, branchId: '', userId: '', state: 'pending',
  })
  const [reasons, setReasons] = useState<Record<string, string>>({})
  const [error, setError] = useState<ReturnType<typeof errorKey>>()
  const [loadingQueue, setLoadingQueue] = useState(false)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const active = useRef<AbortController | null>(null)
  const activeDetail = useRef<AbortController | null>(null)
  const appliedRange = useRef<{ from: string; to: string } | null>(null)
  const cancelDetail = useCallback(() => {
    activeDetail.current?.abort()
    activeDetail.current = null
    setLoadingDetail(false)
  }, [])
  const load = useCallback(async (cursor = '', mode: 'auto' | 'manual' | 'afterWrite' = 'auto') => {
    const range = mode === 'afterWrite' ? appliedRange.current : filters
    if (!range || range.from === null || range.to === null) {
      if (active.current?.signal.aborted !== false) setLoadingQueue(false)
      if (mode === 'afterWrite') setData(undefined)
      if (mode === 'manual') setError('invalid')
      return
    }
    if (range.from && range.to && range.from > range.to) {
      if (active.current?.signal.aborted !== false) setLoadingQueue(false)
      if (mode === 'afterWrite') setData(undefined)
      if (mode === 'manual') setError('dateOrder')
      return
    }
    active.current?.abort()
    cancelDetail()
    const controller = new AbortController()
    active.current = controller
    const { signal } = controller
    setDetail(undefined)
    setReasons({})
    setError(undefined)
    setLoadingQueue(true)
    if (mode === 'afterWrite') setData(undefined)
    const { from, to } = range
    const params = new URLSearchParams({ from: from || '0001-01-01', to: to || '9999-12-31' })
    if (filters.state !== 'all') params.set('state', filters.state)
    if (filters.branchId) params.set('branchId', filters.branchId)
    if (filters.userId) params.set('userId', filters.userId)
    if (cursor) params.set('cursor', cursor)
    try {
      const result = await read<Queue>(url + '?' + params, signal)
      if (!signal.aborted) {
        appliedRange.current = { from, to }
        setData(result)
      }
    } catch (e) {
      if (!signal.aborted) { setData(undefined); setError(errorKey(e)) }
    } finally { if (!signal.aborted) setLoadingQueue(false) }
  }, [cancelDetail, filters])
  useEffect(() => {
    cancelDetail()
    void load()
    const refresh = () => { void load() }
    window.addEventListener('focus', refresh)
    return () => {
      active.current?.abort()
      activeDetail.current?.abort()
      window.removeEventListener('focus', refresh)
    }
  }, [cancelDetail, load])
  const action = useLeaveWrite(() => load('', 'afterWrite'))
  const busy = loadingQueue || loadingDetail
  const disabled = action.disabled || busy
  function changeDate(key: 'from' | 'to', value: string | null) {
    setError(undefined)
    setFilters(current => current[key] === value ? current : { ...current, [key]: value })
  }
  function changeScope(key: 'branchId' | 'userId' | 'state', value: string) {
    if (filters[key] === value) return
    setData(undefined)
    setDetail(undefined)
    setError(undefined)
    setFilters(current => ({ ...current, [key]: value }))
  }
  async function inspect(id: string) {
    activeDetail.current?.abort()
    const controller = new AbortController()
    activeDetail.current = controller
    const { signal } = controller
    setLoadingDetail(true)
    try {
      const item = await read<Detail>(url + '/' + id, signal)
      if (!signal.aborted) setDetail({ id, item })
    } catch { if (!signal.aborted) await load() }
    finally {
      if (activeDetail.current === controller) {
        activeDetail.current = null
        setLoadingDetail(false)
      }
    }
  }
  const employees = new Map(data?.requests.map(r => [r.userId, r.employeeName]))
  return <main className="mx-auto grid max-w-4xl gap-4 p-3">
    <div className={group}>
      <h1 className="text-xl font-semibold">{t('queue')}</h1>
      <Button className={button} disabled={disabled} onClick={() => load('', 'manual')}>{t('refresh')}</Button>
    </div>
    <section className={card}>
      <div className="grid gap-3 sm:grid-cols-2">{(['from', 'to'] as const).map(key =>
        <Field className="grid min-w-0 gap-1" disabled={action.disabled} key={key}>
          <FieldLabel>{t(key === 'from' ? 'start' : 'end')}</FieldLabel>
          <LocaleDateInput className={field} disabled={action.disabled} value={filters[key] ?? ''}
            onChange={value => changeDate(key, value)} onIncomplete={() => changeDate(key, null)} />
        </Field>)}</div>
      <div className={group}>{t('status')}{states.map(state =>
        <Button className={selected} key={state} aria-pressed={filters.state === state} disabled={disabled}
          onClick={() => changeScope('state', state)}>{t(state)}</Button>)}</div>
      <div className={group}>{t('branch')}
        <Button className={selected} aria-pressed={!filters.branchId} disabled={disabled}
          onClick={() => changeScope('branchId', '')}>{t('all')}</Button>
        {data?.branches.map(b => <Button className={selected} key={b.id} aria-pressed={filters.branchId === b.id}
          disabled={disabled} onClick={() => changeScope('branchId', b.id)}>{branchLabel(b, locale)}</Button>)}
      </div>
      <div className={group}>{t('employee')}
        <Button className={selected} aria-pressed={!filters.userId} disabled={disabled}
          onClick={() => changeScope('userId', '')}>{t('all')}</Button>
        {[...employees].map(([userId, name]) => <Button key={userId} className={selected} aria-pressed={filters.userId === userId}
          disabled={disabled} onClick={() => changeScope('userId', userId)}>{name}</Button>)}
      </div>
    </section>
    {action.status}
    {error && <p role="alert">{t(error)}</p>}
    {busy && <p>{t('loading')}</p>}
    {data && <p>{data.total ? t('total', { count: String(data.total) }) : t('empty')}</p>}
    {data?.requests.map(r => {
      const reason = reasons[r.id] ?? ''
      const branch = data.branches.find(b => b.id === r.decisionBranchId)
      const send = (choice: string) => action.write(url + '/' + r.id + '/decision', {
        action: choice, expectedVersion: r.version,
        ...(choice !== 'approve' && { reason: reason.trim() })
      })
      return <article key={r.id} className={card}>
        <h2 className="font-semibold">{r.employeeName} · {r.typeName} · {t(r.paid ? 'paid' : 'unpaid')} · {t(r.state)}</h2>
        {branch && <span>{branchLabel(branch, locale)}</span>}
        <bdi>{format.formatCivilDate(r.startDate)} – {format.formatCivilDate(r.endDate)}</bdi>
        {r.state === 'pending' ? <Projection slices={r.slices} /> : r.slices.map(s =>
          <span key={s.year}>{s.year} · {t('quantity', { days: s.days })}</span>)}
        {r.conflict && <strong>{t(errorKey(Error(r.conflict)))}</strong>}
        {r.requestReason && <p>{r.requestReason}</p>}{r.reason && <p>{r.reason}</p>}
        <Button className={button} disabled={disabled} onClick={() => inspect(r.id)}>{t('details')}</Button>
        {detail?.id === r.id && <div>
          {detail.item.dates.map(d => {
            const day = typeof d === 'string' ? d : d.day
            return <p key={day}>{format.formatCivilDate(day)}</p>
          })}
          {detail.item.events?.map(e => <p key={e.version}>{t(e.state)} {e.reason}</p>)}
        </div>}
        {(r.state === 'approved' || r.state === 'pending') && <>
          {r.state === 'approved' && <p>{t('warn')}</p>}
          <label>{t('decisionReason')}<Input className={field} value={reason} disabled={disabled}
            onChange={e => setReasons({ ...reasons, [r.id]: e.target.value })} /></label>
          <div className={group}>
            {r.state === 'pending' && <Button className={primary}
              disabled={disabled || !!r.conflict || r.slices.some(s => s.available === null || s.available < s.days)}
              onClick={() => send('approve')}>{t('approve')}</Button>}
            <Button className={button} disabled={disabled || !reason.trim() || [...reason.trim()].length > 500}
              onClick={() => send(r.state === 'approved' ? 'cancel' : 'reject')}>{t(r.state === 'approved' ? 'cancel' : 'reject')}</Button>
          </div>
        </>}
      </article>
    })}
    {data?.nextCursor && <Button className={button} disabled={disabled} onClick={() => load(data.nextCursor)}>{t('next')}</Button>}
  </main>
}
