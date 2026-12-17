'use client'

import { useEffect, useState } from 'react'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { useLocale, useTranslations } from 'next-intl'
import { useFormatting } from '@/hooks/useFormatting'
import { attendanceLimits, isAttendanceLimit } from '@/lib/attendance/limits'
import type { OffsetChoice } from '@/lib/attendance/roster-time'
import { branchLabel, button, limitKeys, primary, type RosterKey, type Branch } from './presentation'
import { submission, type Submission } from './submission'

type Shift = { id: string; name: string; startTime: string; endTime: string; retired: boolean; version: number }
type Employee = { id: string; fullName: string }
type Slot = {
  id: string; userId?: string; branch?: Branch; name: string; workingDate: string; endDate: string
  startTime: string; endTime: string; timeZone: string; startOffsetMinutes: number; endOffsetMinutes: number; graceMinutes: number
}
type Offset = Pick<OffsetChoice, 'date' | 'endpoint'> & { offsetMinutes: number }
type Preview = { occurrences: Slot[]; cancellation?: Slot; previewRevision: string }
type Pending = Submission & { url: string }
const shiftsUrl = '/api/attendance/shifts'
const rosterUrl = '/api/attendance/roster'
const selected = button + ' break-words aria-pressed:bg-teal-800 aria-pressed:text-white'
const group = 'flex flex-wrap gap-2'
const card = 'grid min-w-0 gap-3 rounded-xl border p-4'
const blank = { id: '', name: '', startTime: '', endTime: '', version: 0, retired: false }
/** The server codes of a rejected roster write, mapped to their keys under `staff.attendance.roster`. */
const errors = {
  LEAVE_COVERED: 'leaveCovered',
  BOOKING_DEPENDENCY: 'bookingDependency',
  ROSTER_CONFLICT: 'collision', STALE_PREVIEW: 'stale', STALE_VERSION: 'stale', SHIFT_STARTED: 'started',
  NONEXISTENT_TIME: 'gap', INVALID_OFFSET: 'offsetError', INVALID_INTERVAL: 'offsetError',
  GRACE_REQUIRED: 'grace', PERIOD_PROTECTED: 'protected', INVALID_REQUEST: 'invalid', RATE_LIMITED: 'limit',
  IDEMPOTENCY_CONFLICT: 'stale', INVALID_CURSOR: 'stale',
} as const satisfies Record<string, RosterKey>

/** The weekdays of the weekly picker, mapped to their keys under `staff.attendance.roster`. */
const dayKeys = {
  1: 'day1', 2: 'day2', 3: 'day3', 4: 'day4', 5: 'day5', 6: 'day6', 7: 'day7',
} as const satisfies Record<1 | 2 | 3 | 4 | 5 | 6 | 7, RosterKey>

/** The key of a server code, or `undefined` when the code is not one of ours. */
function errorKey(code: string | undefined): RosterKey | undefined {
  if (!code || !Object.hasOwn(errors, code)) return undefined
  return errors[code as keyof typeof errors]
}

function offset(minutes: number) {
  const value = Math.abs(minutes)
  return 'UTC' + (minutes < 0 ? '-' : '+') + String(Math.floor(value / 60)).padStart(2, '0') + ':' + String(value % 60).padStart(2, '0')
}

function Field({ label, value, set, type = 'date' }: {
  label: string; value: string; set: (value: string) => void; type?: 'date' | 'time' | 'text'
}) {
  return <label className="grid min-w-0 gap-1">{label}
    <Input aria-label={label} type={type} dir={type === 'text' ? 'auto' : 'ltr'} className={button + ' w-full'}
      value={value} onValueChange={set} />
  </label>
}

function SlotDetails({ row, employee, branch }: { row: Slot; employee?: string; branch?: Branch }) {
  const format = useFormatting()
  const locale = useLocale()
  const t = useTranslations('staff.attendance')
  const place = row.branch ?? branch
  return <div className="grid gap-1 break-words">
    <strong>{row.name}</strong>
    {employee && <span>{employee}</span>}
    <span>{place && branchLabel(place, locale)} · <bdi>{row.timeZone}</bdi></span>
    <span>{t('roster.start')} <bdi>{format.formatCivilDate(row.workingDate)} · {format.formatWallTime(row.startTime)} · {offset(row.startOffsetMinutes)}</bdi></span>
    <span>{t('roster.end')} <bdi>{format.formatCivilDate(row.endDate)} · {format.formatWallTime(row.endTime)} · {offset(row.endOffsetMinutes)}</bdi></span>
    <span>{t('graceMinutes')} · {row.graceMinutes}</span>
  </div>
}

async function read(url: string, signal: AbortSignal) {
  const res = await fetch(url, { cache: 'no-store', signal })
  if (res.status === 400) {
    const { code } = await res.json()
    if (isAttendanceLimit(code)) throw new Error(code)
  }
  if (!res.ok) throw new Error(res.status >= 500 ? 'service' : 'access')
  return res.json()
}

export function AttendanceRoster({ manager }: { manager: boolean }) {
  const t = useTranslations('staff.attendance')
  const locale = useLocale()
  const [branches, setBranches] = useState<Branch[]>()
  const [branch, setBranch] = useState<Branch>()
  const [error, setError] = useState(false)
  useEffect(() => {
    if (!manager) return
    const controller = new AbortController()
    read('/api/attendance/manager-correction', controller.signal).then(data => {
      if (!controller.signal.aborted) setBranches(data.branches)
    }).catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => controller.abort()
  }, [manager])
  return <section className="mx-auto grid max-w-4xl gap-4 p-3">
    <h1 className="text-2xl font-semibold">{t(manager ? 'roster.manage' : 'roster.mine')}</h1>
    {manager && <div className={group}>
      {error ? t('access') : !branches ? t('loading') : !branches.length ? t('empty') : branches.map(b =>
        <Button className={selected} key={b.id} aria-pressed={branch?.id === b.id}
          onClick={() => setBranch(b)}>{branchLabel(b, locale)}</Button>)}
    </div>}
    {(!manager || branch) && <Schedule key={branch?.id ?? 'mine'} branch={branch} />}
  </section>
}

function Schedule({ branch }: { branch?: Branch }) {
  const t = useTranslations('staff.attendance.roster')
  const common = useTranslations('staff.attendance')
  const format = useFormatting()
  const [today] = useState(() => new Intl.DateTimeFormat('sv-SE', { timeZone: format.context.timeZone })
    .format(format.context.referenceTime))
  const [from, setFrom] = useState(today)
  const [to, setTo] = useState(() => new Date(Date.parse(today) + 30 * 86400000).toISOString().slice(0, 10))
  const [filter, setFilter] = useState('')
  const [rows, setRows] = useState<Slot[]>()
  const [cursor, setCursor] = useState('')
  const [next, setNext] = useState('')
  const [definitions, setDefinitions] = useState<Shift[]>([])
  const [staff, setStaff] = useState<Employee[]>([])
  const [edit, setEdit] = useState(blank)
  const [shift, setShift] = useState<Shift>()
  const [people, setPeople] = useState<string[]>([])
  const [date, setDate] = useState(today)
  const [until, setUntil] = useState(today)
  const [weekly, setWeekly] = useState(false)
  const [days, setDays] = useState<number[]>([])
  const [target, setTarget] = useState<Slot>()
  const [choices, setChoices] = useState<OffsetChoice[]>([])
  const [offsets, setOffsets] = useState<Offset[]>([])
  const [preview, setPreview] = useState<Preview>()
  const [conflicts, setConflicts] = useState<Slot[]>([])
  const [covered, setCovered] = useState<{userId:string; workingDate:string}[]>([])
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<Pending>()
  const [message, setMessage] = useState<keyof typeof attendanceLimits | RosterKey | ''>('')
  const [version, refresh] = useState(0)
  const [loadError, setLoadError] = useState<keyof typeof attendanceLimits | 'access' | 'service' | ''>('')
  const limitNotice = (code: keyof typeof attendanceLimits) =>
    common(limitKeys[code], { limit: attendanceLimits[code] })
  const branchId = branch?.id
  const name = (id?: string) => staff.find(p => p.id === id)?.fullName
  const query = new URLSearchParams({ from, to, ...(branchId && { branchId }), ...(filter && { userId: filter }),
    ...(cursor && { cursor }) }).toString()

  useEffect(() => {
    if (!branchId) return
    const controller = new AbortController()
    const { signal } = controller
    async function options() {
      const shifts: Shift[] = []
      let cursor = ''
      do {
        const data = await read(shiftsUrl + '?branchId=' + branchId + (cursor ? '&cursor=' + cursor : ''), signal)
        if (signal.aborted) return
        shifts.push(...data.definitions)
        cursor = data.nextCursor
        if (!cursor) setStaff(data.employees)
      } while (cursor)
      setDefinitions(shifts.filter(s => !s.retired))
    }
    options().catch(() => {
      if (!signal.aborted) { setDefinitions([]); setStaff([]); setMessage('access') }
    })
    return () => controller.abort()
  }, [branchId, version])

  useEffect(() => {
    if (!from || !to || from > to) return
    const controller = new AbortController()
    const url = (branchId ? rosterUrl : '/api/my/attendance/roster') + '?' + query
    read(url, controller.signal).then(data => {
      if (controller.signal.aborted) return
      setRows(data.occurrences)
      setNext(data.nextCursor ?? '')
      setLoadError('')
    }).catch(error => {
      if (controller.signal.aborted) return
      setRows([])
      setNext('')
      const reason = typeof error?.message === 'string' ? error.message : ''
      setLoadError(isAttendanceLimit(reason) ? reason : reason === 'access' ? 'access' : 'service')
    })
    return () => controller.abort()
  }, [query, branchId, version, from, to])

  function resetPreview() {
    setPreview(undefined)
    setConflicts([])
    setCovered([])
    setOffsets([])
    setChoices([])
    setMessage('')
  }
  function reload() {
    setRows(undefined)
    setCursor('')
    setNext('')
    refresh(n => n + 1)
  }
  const action = target ? 'replace' : 'publish'
  const intent = { action, branchId, definitionId: shift?.id, definitionVersion: shift?.version,
    ...(target ? { occurrenceId: target.id } : { userIds: people }),
    ...(!target && weekly ? { from: date, to: until, weekdays: days } : { date }), offsets }
  const valid = shift && date && (target || (people.length && (!weekly || (until >= date && days.length))))
  const disabled = busy || !!pending
  async function send(url: string, body: object, retry?: Pending) {
    const checking = url.endsWith('/preview')
    const req = retry ?? { url, ...submission(body) }
    setBusy(true)
    setMessage('')
    setPreview(undefined)
    setConflicts([])
    setCovered([])
    try {
      const response = await fetch(url, { method: url === shiftsUrl ? 'PUT' : 'POST', cache: 'no-store', body: req.body,
        headers: { 'Content-Type': 'application/json', ...(!checking && { 'Idempotency-Key': req.key }) } })
      if (response.status >= 500) throw new Error('Unconfirmed')
      const data = await response.json()
      const code = typeof data?.code === 'string' ? data.code : undefined
      setPending(undefined)
      if (!response.ok) {
        if (code === 'ROSTER_CONFLICT') setConflicts(data.conflicts ?? [])
        if (code === 'LEAVE_COVERED') setCovered(data.conflicts ?? [])
        setMessage(isAttendanceLimit(code) ? code :
          errorKey(code) ?? ([401, 403, 404].includes(response.status) ? 'access' : 'service'))
        if ([401, 403, 404, 409].includes(response.status)) {
          reload()
          setShift(undefined)
          setEdit(blank)
          setTarget(undefined)
        }
      } else if (checking) {
        if (data.choices) setChoices(data.choices)
        else setPreview(data)
      } else {
        resetPreview()
        setTarget(undefined)
        setShift(undefined)
        setEdit(blank)
        setPeople([])
        setMessage('saved')
        reload()
      }
    } catch {
      if (checking) setMessage('service')
      else { setMessage('uncertain'); setPending(req); reload() }
    } finally { setBusy(false) }
  }
  const changeDefinition = (retired: boolean) => send(shiftsUrl, { branchId, definitionId: edit.id || undefined,
    expectedVersion: edit.version, name: edit.name, startTime: edit.startTime, endTime: edit.endTime, retired })
  const validShift = edit.name.trim() && edit.startTime && edit.endTime && edit.startTime !== edit.endTime
  const cancel = (id: string) => ({ action: 'cancel', branchId, occurrenceId: id })
  const previewUrl = rosterUrl + '/preview'

  return <div className="grid min-w-0 gap-5">
    {branch && <fieldset disabled={disabled} className="grid min-w-0 gap-4">
      <div className={card}>
        <h2 className="font-semibold">{t('definitions')}</h2>
        {definitions.map(d => <div className={group} key={d.id}>
          <Button className={selected} aria-pressed={shift?.id === d.id}
            onClick={() => { resetPreview(); setShift(d) }}>
            {d.name} · {format.formatWallTime(d.startTime)} – {format.formatWallTime(d.endTime)}
          </Button>
          <Button className={button} onClick={() => { resetPreview(); setEdit(d) }}>{t('edit')} · {d.name}</Button>
        </div>)}
        <div className="grid gap-2 sm:grid-cols-3">
          <Field label={t('name')} type="text" value={edit.name} set={name => setEdit({ ...edit, name })} />
          <Field label={t('start')} type="time" value={edit.startTime} set={startTime => setEdit({ ...edit, startTime })} />
          <Field label={t('end')} type="time" value={edit.endTime} set={endTime => setEdit({ ...edit, endTime })} />
        </div>
        {edit.startTime && edit.endTime && edit.endTime < edit.startTime && <p>{t('overnight')}</p>}
        <div className={group}>
          <Button className={primary} data-agent-confirm={t('save')} disabled={!validShift}
            onClick={() => changeDefinition(false)}>{t(edit.id ? 'save' : 'create')}</Button>
          {edit.id && <>
            <Button className={button} data-agent-confirm={t('retire')} disabled={!validShift}
              onClick={() => changeDefinition(true)}>{t('retire')}</Button>
            <Button className={button} onClick={() => setEdit(blank)}>{common('cancel')}</Button>
          </>}
        </div>
      </div>
      <div className={card}>
        <h2 className="font-semibold">{target ? t('replace') : t('assign')}</h2>
        {target ? <>
          <SlotDetails row={target} employee={name(target.userId)} />
          <Button className={button} onClick={() => { resetPreview(); setTarget(undefined) }}>{common('cancel')}</Button>
        </> : <>
          <div className={group}>
            {!staff.length && common('noEmployees')}
            {staff.map(p => <Button className={selected} key={p.id} aria-pressed={people.includes(p.id)}
              onClick={() => {
                resetPreview()
                setPeople(people.includes(p.id) ? people.filter(id => id !== p.id) : [...people, p.id])
              }}>{p.fullName}</Button>)}
          </div>
          <Button className={selected} aria-pressed={weekly}
            onClick={() => { resetPreview(); setWeekly(!weekly) }}>{t('weekly')}</Button>
        </>}
        <Field label={t('date')} value={date} set={value => { resetPreview(); setDate(value) }} />
        {!target && weekly && <>
          <Field label={t('until')} value={until} set={value => { resetPreview(); setUntil(value) }} />
          <div className={group}>
            {([1, 2, 3, 4, 5, 6, 7] as const).map(day => <Button className={selected} key={day} aria-pressed={days.includes(day)}
              onClick={() => {
                resetPreview()
                setDays(days.includes(day) ? days.filter(d => d !== day) : [...days, day])
              }}>{t(dayKeys[day])}</Button>)}
          </div>
        </>}
        {choices.map(choice => <div key={choice.date + choice.endpoint} className={group}>
          <span>{t('chooseOffset')} · {format.formatCivilDate(choice.date)} · {t(choice.endpoint)}</span>
          {choice.offsets.map(minutes => {
            const matches = (o: Offset) => o.date === choice.date && o.endpoint === choice.endpoint
            return <Button key={minutes} className={selected} aria-pressed={offsets.find(matches)?.offsetMinutes === minutes}
              onClick={() => {
                setPreview(undefined)
                setOffsets([...offsets.filter(o => !matches(o)), {
                  date: choice.date, endpoint: choice.endpoint, offsetMinutes: minutes,
                }])
              }}><bdi dir="ltr">{offset(minutes)}</bdi></Button>
          })}
        </div>)}
        <Button className={primary} disabled={!valid || offsets.length < choices.length}
          onClick={() => send(previewUrl, intent)}>{t('preview')}</Button>
      </div>
    </fieldset>}
    <p aria-live="polite">{busy ? common('saving') : message && (isAttendanceLimit(message) ? limitNotice(message) : t(message))}</p>
    {conflicts.map(row => <SlotDetails row={row} key={row.id} employee={name(row.userId)} />)}
    {covered.some(row => name(row.userId)) && <ul className="grid max-h-64 gap-1 overflow-y-auto break-words">
      {covered.map(row => {
        const employee = name(row.userId)
        return employee && <li key={row.userId + row.workingDate}>
          {t('leaveCoveredDate', { employee, date: format.formatCivilDate(row.workingDate) })}
        </li>
      })}
    </ul>}
    {pending && <Button className={button} disabled={busy} data-agent-confirm={common('retrySame')}
      onClick={() => send(pending.url, {}, pending)}>{common('retrySame')}</Button>}
    {preview && <div className={card}>
      <h2 className="font-semibold">{t('review')}</h2>
      {preview.cancellation && <>
        <p>{t('removing')}</p>
        <SlotDetails row={preview.cancellation} branch={branch} employee={name(preview.cancellation.userId)} />
      </>}
      {preview.occurrences.map(r => <SlotDetails key={r.workingDate + r.userId} row={r} branch={branch} employee={name(r.userId)} />)}
      <Button className={primary} disabled={disabled} data-agent-confirm={t('review')}
        onClick={() => send(rosterUrl, { ...(!preview.occurrences.length && preview.cancellation
          ? cancel(preview.cancellation.id) : intent), previewRevision: preview.previewRevision })}>
        {t(preview.occurrences.length ? action : 'confirmCancel')}
      </Button>
      <Button className={button} onClick={resetPreview}>{common('cancel')}</Button>
    </div>}
    <fieldset disabled={disabled} className={card}>
      <h2 className="font-semibold">{t('schedule')}</h2>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label={t('from')} value={from} set={value => { setFrom(value); setCursor(''); setRows(undefined) }} />
        <Field label={t('to')} value={to} set={value => { setTo(value); setCursor(''); setRows(undefined) }} />
      </div>
      {branch && <div className={group}>
        {staff.map(p => <Button key={p.id} className={selected} aria-pressed={filter === p.id}
          onClick={() => { setCursor(''); setRows(undefined); setFilter(filter === p.id ? '' : p.id) }}>
          {t('filter')} · {p.fullName}
        </Button>)}
      </div>}
      <Button className={button} onClick={() => { resetPreview(); reload() }}>{common('refresh')}</Button>
      {!from || !to || from > to ? t('invalid') : !rows ? common('loading') : loadError ? (isAttendanceLimit(loadError) ? limitNotice(loadError) : common(loadError))
        : !rows.length ? t('empty') : rows.map(r => <article className="grid gap-2 border-t py-3" key={r.id}>
          <SlotDetails row={r} employee={name(r.userId)} />
          {branch && <div className={group}>
            <Button className={button} onClick={() => {
              resetPreview()
              setTarget(r)
              setDate(r.workingDate)
            }}>{t('replace')}</Button>
            <Button className={button} onClick={() => {
              resetPreview()
              setTarget(undefined)
              void send(previewUrl, cancel(r.id))
            }}>{t('remove')}</Button>
          </div>}
        </article>)}
      {next && rows && <Button className={button} onClick={() => {
        setRows(undefined)
        setCursor(next)
      }}>{t('next')}</Button>}
    </fieldset>
  </div>
}
