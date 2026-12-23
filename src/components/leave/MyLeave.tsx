'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { MovementHistory, type Movement } from './MovementHistory'
import { Overtime } from './Overtime'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { LocaleDateInput } from '@/components/ui/LocaleDateInput'
import { useLocale, useTranslations } from 'next-intl'
import { useFormatting } from '@/hooks/useFormatting'
import { branchLabel, button, primary, type Branch } from '../attendance/presentation'
import { card, errorKey, field, group, Projection, read, selected, useLeaveWrite, type Item, type Slice } from './shared'

type Option = { id: string; name: string; paid: boolean }
type List = { branches: Branch[]; types: Option[]; requests: Item[]; nextCursor?: string }
type Balances = { balances: { type: Option; history?: Movement[]; opening: number | null; available: number | null; pending: number }[]; nextCursor?: string }
type Preview = { dates: { day: string; occurrenceId: string | null }[]; slices: Slice[]; previewRevision: string; timeZone: string }
const url = '/api/my/leave'

export function MyLeave() {
  const t = useTranslations('staff.leave')
  const locale = useLocale()
  const format = useFormatting()
  const [today] = useState(() => new Intl.DateTimeFormat('sv-SE', { timeZone: format.context.timeZone }).format(format.context.referenceTime))
  const [start, setStart] = useState(today)
  const [end, setEnd] = useState(today)
  const [year, setYear] = useState(today.slice(0, 4))
  const [yearInput, setYearInput] = useState(year)
  const [overtime, setOvertime] = useState(false)
  const [reason, setReason] = useState('')
  const [branch, setBranch] = useState('')
  const [type, setType] = useState('')
  const [view, setView] = useState<Preview>()
  const [list, setList] = useState<List>()
  const [balances, setBalances] = useState<Balances>()
  const [error, setError] = useState<ReturnType<typeof errorKey>>()
  const [loading, setLoading] = useState(false)
  const active = useRef<AbortController | null>(null)
  const load = useCallback(async (cursor = '', balancesCursor = '') => {
    active.current?.abort()
    const controller = new AbortController()
    active.current = controller
    const { signal } = controller
    setLoading(true)
    setError(undefined)
    setView(undefined)
    try {
      const data = await read<List>(url + '?from=0001-01-01&to=9999-12-31' + (cursor ? '&cursor=' + cursor : ''), signal)
      const summary = await read<Balances>(url + '/balances?year=' + year + (balancesCursor ? '&cursor=' + balancesCursor : ''), signal)
      if (!signal.aborted) { setList(data); setBalances(summary) }
    } catch (e) {
      if (!signal.aborted) { setList(undefined); setBalances(undefined); setError(errorKey(e)) }
    } finally { if (!signal.aborted) setLoading(false) }
  }, [year])
  useEffect(() => { void load(); return () => active.current?.abort() }, [load])
  const action = useLeaveWrite(() => load())
  const branchId = list?.branches.find(b => b.id === branch)?.id ?? list?.branches[0]?.id
  const typeId = list?.types.find(o => o.id === type)?.id ?? list?.types[0]?.id
  const input = { branchId, typeId, startDate: start, endDate: end, ...(reason.trim() && { reason: reason.trim() }) }
  const disabled = action.disabled || loading
  async function preview() {
    if (start && end && start > end) { setView(undefined); setError('dateOrder'); return }
    const signal = active.current?.signal
    setLoading(true)
    setView(undefined)
    setError(undefined)
    try {
      const data = await read<Preview>(url + '/preview', signal, input)
      if (!signal?.aborted) setView(data)
    } catch (e) { if (!signal?.aborted) setError(errorKey(e)) }
    finally { if (!signal?.aborted) setLoading(false) }
  }
  return <main className="mx-auto grid max-w-4xl gap-4 p-3">
    <div className={group}><h1 className="text-xl font-semibold">{t('myLeave')}</h1>
      <Button className={button} disabled={disabled} onClick={() => load()}>{t('refresh')}</Button></div>
    <Button className={button} aria-expanded={overtime} onClick={() => setOvertime(!overtime)}>{t('overtime')}</Button>
    {overtime && <Overtime personal />}
    {action.status}
    {error && <p role="alert">{t(error)}</p>}
    {loading && <p>{t('loading')}</p>}
    <section className={card}><h2>{t('balances')}</h2>
      <label>{t('year')}<Input className={field} disabled={disabled} type="number" min={1} max={9999}
        value={yearInput} onChange={e => setYearInput(e.target.value)}
        onBlur={() => {
          const valid = /^[1-9]\d{0,3}$/.test(yearInput) ? yearInput.padStart(4, '0') : year
          setYearInput(valid); setYear(valid)
        }} /></label>
      {balances?.balances.map(b => <div key={b.type.id} className={group}>
        <strong>{b.type.name} · {t(b.type.paid ? 'paid' : 'unpaid')}</strong>
        {b.available === null ? t('unset') : <>
          <span>{t('opening', { value: String(b.opening) })}</span><span>{t('available', { value: String(b.available) })}</span>
          <span>{t('reserved', { value: String(b.pending) })}</span>
          <MovementHistory rows={b.history ?? []} /></>}
      </div>)}
      {balances?.nextCursor && <Button className={button} disabled={disabled} onClick={() => load('', balances.nextCursor)}>{t('next')}</Button>}
    </section>
    {list && (list.types.length ? <section className={card}>
      <h2>{t('branch')}</h2><div className={group}>{list.branches.map(b =>
        <Button key={b.id} disabled={disabled} aria-pressed={branchId === b.id} className={selected}
          onClick={() => { setView(undefined); setBranch(b.id) }}>{branchLabel(b, locale)}</Button>)}</div>
      <h2>{t('type')}</h2><div className={group}>{list.types.map(o =>
        <Button key={o.id} disabled={disabled} aria-pressed={typeId === o.id} className={selected}
          onClick={() => { setView(undefined); setType(o.id) }}>{o.name} · {t(o.paid ? 'paid' : 'unpaid')}</Button>)}</div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field className="grid min-w-0 gap-1" disabled={disabled}>
          <FieldLabel>{t('start')}</FieldLabel>
          <LocaleDateInput className={field} disabled={disabled} value={start}
            onChange={value => { setView(undefined); setStart(value) }} />
        </Field>
        <Field className="grid min-w-0 gap-1" disabled={disabled}>
          <FieldLabel>{t('end')}</FieldLabel>
          <LocaleDateInput className={field} disabled={disabled} value={end}
            onChange={value => { setView(undefined); setEnd(value) }} />
        </Field>
      </div>
      <label>{t('private')}<Input className={field} disabled={disabled} value={reason}
        onChange={e => { setView(undefined); setReason(e.target.value) }} /></label>
      <p>{t('limit')} {t('lookback')}</p>
      <Button className={button} disabled={disabled} onClick={preview}>{t('preview')}</Button>
      {view && <>
        <strong>{view.timeZone}</strong>
        <ul className="grid gap-1 sm:grid-cols-2">{view.dates.map(d => <li key={d.day}>
          <bdi>{format.formatCivilDate(d.day)}</bdi> · {t(d.occurrenceId ? 'shift' : 'off')}
        </li>)}</ul>
        <Projection slices={view.slices} />
        {view.slices.every(s => s.available !== null && s.available >= s.days) &&
          <Button className={primary} disabled={disabled} onClick={() => action.write(url, { ...input, previewRevision: view.previewRevision })}>{t('submit')}</Button>}
      </>}
    </section> : <p>{t('noTypes')}</p>)}
    <h2>{t('historyTitle')}</h2>
    {list && !list.requests.length && <p>{t('empty')}</p>}
    {list?.requests.map(r => <article key={r.id} className={card}>
      <strong>{r.typeName} · {t(r.paid ? 'paid' : 'unpaid')} · {t(r.state)}</strong>
      <bdi>{format.formatCivilDate(r.startDate)} – {format.formatCivilDate(r.endDate)}</bdi>
      {r.slices?.map(s => <span key={s.year}>{s.year} · {t('quantity', { days: s.days })}</span>)}
      {r.requestReason && <p>{r.requestReason}</p>}{r.reason && <p>{r.reason}</p>}
      {r.canWithdraw && <Button className={button} disabled={disabled} onClick={() => action.write(url + '/' + r.id + '/withdraw', { expectedVersion: r.version })}>{t('withdraw')}</Button>}
    </article>)}
    {list?.nextCursor && <Button className={button} disabled={disabled} onClick={() => load(list.nextCursor)}>{t('next')}</Button>}
  </main>
}
