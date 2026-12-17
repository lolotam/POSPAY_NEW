'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { useTranslations } from 'next-intl'
import { button, primary } from '../attendance/presentation'
import { card, field, group, read, selected, useLeaveWrite } from './shared'
import { MovementHistory, type Movement } from './MovementHistory'

type Option = { id: string; name: string }
type Catalogue = { employees: Option[]; types: (Option & { retired: boolean; paid: boolean })[]; nextCursor?: string }
type Summary = { id: string | null; available: number; opening: number; revision: string; pending: number; history: Movement[]; nextCursor?: string }

export function LeaveAllowances() {
  const t = useTranslations('staff.leave')
  const [catalogue, setCatalogue] = useState<Catalogue>()
  const [type, setType] = useState('')
  const [employee, setEmployee] = useState('')
  const [year, setYear] = useState(String(new Date().getUTCFullYear()))
  const [name, setName] = useState('')
  const [paid, setPaid] = useState(true)
  const [days, setDays] = useState('')
  const [reason, setReason] = useState('')
  const [summary, setSummary] = useState<Summary>()
  const [failed, setFailed] = useState(false)
  const [loading, setLoading] = useState(false)
  const active = useRef<AbortController | null>(null)
  const load = useCallback(async () => {
    active.current?.abort()
    const controller = new AbortController()
    active.current = controller
    const { signal } = controller
    setLoading(true)
    setFailed(false)
    setSummary(undefined)
    setDays('')
    setReason('')
    try {
      const data = await read<Catalogue>('/api/leave/types', signal)
      while (data.nextCursor && !signal.aborted) {
        const more = await read<Catalogue>('/api/leave/types?cursor=' + data.nextCursor, signal)
        data.types.push(...more.types)
        data.nextCursor = more.nextCursor
      }
      if (signal.aborted) return
      setCatalogue(data)
      const typeId = data.types.find(o => o.id === type)?.id ?? data.types[0]?.id
      const userId = data.employees.find(o => o.id === employee)?.id ?? data.employees[0]?.id
      if (!typeId || !userId || !/^[1-9]\d{3}$/.test(year)) return
      const url = '/api/leave/allowances?' + new URLSearchParams({ userId, typeId, year })
      const result = await read<Summary>(url, signal)
      while (result.nextCursor && !signal.aborted) {
        const more = await read<Summary>(url + '&cursor=' + result.nextCursor, signal)
        result.history.push(...more.history)
        result.nextCursor = more.nextCursor
      }
      if (!signal.aborted) setSummary(result)
    } catch { if (!signal.aborted) { setFailed(true); setCatalogue(undefined) } }
    finally { if (!signal.aborted) setLoading(false) }
  }, [employee, type, year])
  useEffect(() => { void load(); return () => active.current?.abort() }, [load])
  const action = useLeaveWrite(load)
  const disabled = loading || action.disabled
  const current = catalogue?.types.find(o => o.id === type) ?? catalogue?.types[0]
  const userId = catalogue?.employees.find(o => o.id === employee)?.id ?? catalogue?.employees[0]?.id
  const opening = !summary?.id
  return <main className="mx-auto grid max-w-4xl gap-4 p-3">
    <div className={group}><h1 className="text-xl font-semibold">{t('catalog')}</h1>
      <Button className={button} disabled={disabled} onClick={() => load()}>{t('refresh')}</Button></div>
    {action.status}{failed && <p role="alert">{t('error')}</p>}
    <section className={card}>
      <label>{t('newType')}<Input className={field} value={name} onChange={e => setName(e.target.value)} /></label>
      <div className={group}>
        {[true, false].map(value => <Button key={String(value)} className={selected} aria-pressed={paid === value}
          onClick={() => setPaid(value)}>{t(value ? 'paid' : 'unpaid')}</Button>)}
        <Button className={primary} disabled={disabled || !name.trim()}
          onClick={() => action.write('/api/leave/types', { name: name.trim(), paid })}>{t('create')}</Button>
      </div>
      <h2>{t('type')}</h2><div className={group}>{catalogue?.types.map(o => <Button key={o.id}
        className={selected} disabled={disabled} aria-pressed={o.id === current?.id} onClick={() => setType(o.id)}>
        {o.name} · {t(o.paid ? 'paid' : 'unpaid')} {o.retired && t('retired')}</Button>)}</div>
      {current && !current.retired && <Button className={button} disabled={disabled}
        onClick={() => action.write('/api/leave/types/' + current.id + '/retire', {})}>{t('retire')}</Button>}
    </section>
    <section className={card}><h2>{t('employee')}</h2>
      <div className={group}>{catalogue?.employees.map(e => <Button className={selected} key={e.id} disabled={disabled}
        aria-pressed={userId === e.id} onClick={() => setEmployee(e.id)}>{e.name}</Button>)}</div>
      <label>{t('year')}<Input className={field} type="number" min={1} max={9999} disabled={action.disabled}
        value={year} onChange={e => setYear(e.target.value)} /></label>
      {loading && <p>{t('loading')}</p>}
      {current && summary && <>
        {opening ? <p>{t('unset')}</p> : <>
          <div className={group}><strong>{t('available', { value: String(summary.available) })}</strong>
            {t('opening', { value: String(summary.opening) })} · {t('reserved', { value: String(summary.pending) })}</div>
          <MovementHistory key={summary.id} rows={summary.history} />
          <label>{t('why')}<Input className={field} value={reason} onChange={e => setReason(e.target.value)} /></label>
        </>}
        {(!opening || !current.retired) && <>
          <label>{t(opening ? 'initial' : 'delta')}<Input className={field} type="number" value={days} onChange={e => setDays(e.target.value)} /></label>
          <Button className={primary} disabled={disabled || !days || !Number.isInteger(Number(days)) ||
            (opening ? Number(days) < 0 : !Number(days) || !reason.trim())}
            onClick={() => opening ? action.write('/api/leave/allowances', {
              userId, typeId: current.id, year: Number(year), openingDays: Number(days)
            }) : action.write('/api/leave/allowances/' + summary.id + '/adjustments', {
              deltaDays: Number(days), reason: reason.trim(), expectedRevision: summary.revision
            })}>{t(opening ? 'set' : 'adjust')}</Button>
        </>}
      </>}
    </section>
  </main>
}
