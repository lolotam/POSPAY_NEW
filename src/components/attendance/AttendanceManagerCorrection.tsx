'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@ui-sdk/react/button'
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { Textarea } from '@ui-sdk/react/textarea'
import { useLocale, useTranslations } from 'next-intl'
import { useFormatting } from '@/hooks/useFormatting'
import { branchLabel, button, primary, type Branch } from './presentation'
import { postAttendance, submission, type Submission } from './submission'

const url = '/api/attendance/manager-correction'
type Employee = { id: string; fullName: string }
type Action = 'clock_in' | 'clock_out'
type Selection = {
  businessDate: string; timeZone: string; serverNow: string
  allowedActions: Action[]; expectedAttendanceId: string | null
}
type Receipt = { occurredAt: string; recordedAt: string; timeZone: string; action: Action; replay: boolean }

// Probe offsets on either side of the selected day, then round-trip every
// candidate. A gap has no match and a fold requires a deliberate choice.
export function wallInstants(day: string, time: string, timeZone: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return []
  const wall = Date.parse(day + 'T' + time + ':00Z')
  const format = new Intl.DateTimeFormat('en-GB', { timeZone, calendar: 'gregory', hourCycle: 'h23',
    numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
  const local = (instant: number) => {
    const p = Object.fromEntries(format.formatToParts(instant).map(part => [part.type, part.value]))
    return Date.parse(p.year + '-' + p.month + '-' + p.day + 'T' + p.hour + ':' + p.minute + ':00Z')
  }
  const offsets = new Set([-86400000, 0, 86400000].map(delta => local(wall + delta) - (wall + delta)))
  return [...offsets].map(offset => wall - offset).filter(candidate => local(candidate) === wall)
    .map(candidate => new Date(candidate).toISOString()).sort()
}

const errors = {
  CORRECTION_OUTSIDE_BUSINESS_DAY: 'earlierDay', CORRECTION_IN_FUTURE: 'future',
  INVALID_CHRONOLOGY: 'chronology', INVALID_OCCURRED_AT: 'invalidTime', INVALID_REASON: 'reasonLimit',
  IDEMPOTENCY_CONFLICT: 'conflict', WINDOW_ALREADY_USED: 'usedManual', ASSISTANCE_REQUIRED: 'assistance',
  ATTENDANCE_CHANGED: 'changed', NO_OPEN_ATTENDANCE: 'missing', ALREADY_CLOCKED_IN: 'duplicate',
  BRANCH_MISMATCH: 'mismatch', PERIOD_PROTECTED: 'roster.protected',
} as const

export function AttendanceManagerCorrection() {
  const t = useTranslations('staff.attendance')
  const locale = useLocale()
  const [branches, setBranches] = useState<Branch[]>()
  const [branchId, setBranch] = useState('')
  const [employees, setEmployees] = useState<Employee[]>()
  const [employeeUserId, setEmployee] = useState('')
  const [selection, setSelection] = useState<Selection>()
  const [action, setAction] = useState<Action>()
  const [reason, setReason] = useState('')
  const [time, setTime] = useState<string>()
  const [choice, setChoice] = useState('')
  const [problem, setProblem] = useState('')
  const [pending, setPending] = useState<Submission>()
  const [receipt, setReceipt] = useState<Receipt>()
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const current = useRef<AbortController | null>(null)
  const sending = useRef(false)
  const format = useFormatting({ timeZone: selection?.timeZone })
  const recorded = useFormatting({ timeZone: receipt?.timeZone })

  const load = useCallback(async (branch = '', employee = '', message = '', success?: Receipt) => {
    current.current?.abort()
    const controller = new AbortController()
    current.current = controller
    setLoading(true)
    setBranch(branch)
    setEmployee(employee)
    if (!branch) setBranches(undefined)
    if (!employee) setEmployees(undefined)
    setSelection(undefined)
    setPending(undefined)
    setAction(undefined)
    setTime(undefined)
    setChoice('')
    setReason('')
    setReceipt(success)
    setProblem(message)
    const query = new URLSearchParams()
    if (branch) query.set('branchId', branch)
    if (employee) query.set('employeeUserId', employee)
    try {
      const response = await fetch(url + (branch ? '?' + query : ''), { cache: 'no-store', signal: controller.signal })
      const data = await response.json()
      if (controller.signal.aborted) return
      if (!response.ok) {
        setProblem(t(response.status < 500 ? 'forbidden' : 'service'))
        setEmployees(undefined)
        setBranches(undefined)
        setReceipt(undefined)
      } else if (employee) setSelection(data)
      else if (branch) setEmployees(data.employees)
      else setBranches(data.branches)
    } catch {
      if (!controller.signal.aborted) setProblem(t(navigator.onLine ? 'service' : 'offlineCorrection'))
    } finally { if (!controller.signal.aborted) setLoading(false) }
  }, [t])
  useEffect(() => {
    void load()
    return () => current.current?.abort()
  }, [load])

  async function send(request: Submission) {
    if (sending.current) return
    if (!navigator.onLine) return setProblem(t('offlineCorrection'))
    sending.current = true
    setSaving(true)
    setProblem('')
    setReceipt(undefined)
    const controller = new AbortController()
    current.current = controller
    try {
      const { response, data, replay } = await postAttendance(url, request, controller.signal)
      if (controller.signal.aborted) return
      if (response.ok) await load(branchId, employeeUserId, '', { ...data, replay })
      else if ([401, 403, 404].includes(response.status)) await load('', '', t('forbidden'))
      else if (response.status === 429) setProblem(t('limited', { seconds: response.headers.get('Retry-After') || '60' }))
      else await load(branchId, employeeUserId, t(errors[data.code as keyof typeof errors] ?? 'service'))
    } catch {
      if (controller.signal.aborted) return
      setPending(request)
      setProblem(t('unknown'))
    } finally { sending.current = false; setSaving(false) }
  }

  const options = selection && time ? wallInstants(selection.businessDate, time, selection.timeZone) : []
  const occurredAt = options.length === 1 ? options[0] : options.find(value => value === choice)
  const count = Array.from(reason.trim()).length
  const valid = count >= 1 && count <= 500 && (time === undefined || !!occurredAt)
  const locked = saving || !!pending
  const selectedBranch = branches?.find(b => b.id === branchId)
  const person = employees?.find(e => e.id === employeeUserId)
  const optionClass = button + ' text-start aria-pressed:bg-teal-800 aria-pressed:text-white'

  return <section className="mx-auto max-w-xl space-y-5 break-words px-2 py-6 text-start">
    <h1 className="text-2xl font-bold">{t('correction')}</h1>
    {receipt && <div role="status" className="rounded-xl bg-teal-50 p-4 text-teal-950">
      <strong>{t(receipt.replay ? 'recovered' : 'success')} · {t(receipt.action)}</strong>
      <p>{t('effective')} <bdi>{recorded.formatInstant(receipt.occurredAt, { seconds: true })}</bdi></p>
      <p>{t('recorded')} <bdi>{recorded.formatInstant(receipt.recordedAt, { seconds: true })}</bdi></p>
      <bdi>{receipt.timeZone}</bdi>
    </div>}
    {problem && <p role="alert">{problem}</p>}
    {branches && <fieldset className="grid min-w-0 gap-2">
      <legend>{t('chooseBranch')}</legend>
      {!branches.length && <p>{t('empty')}</p>}
      {branches.map(b => <Button key={b.id} className={optionClass} disabled={locked} aria-pressed={b.id === branchId}
        onClick={() => load(b.id)}>{branchLabel(b, locale)}</Button>)}
    </fieldset>}
    {employees && <fieldset className="grid min-w-0 gap-2">
      <legend>{t('chooseEmployee')}</legend>
      {!employees.length && <p>{t('noEmployees')}</p>}
      {employees.map(e => <Button key={e.id} className={optionClass} disabled={locked} aria-pressed={e.id === employeeUserId}
        onClick={() => load(branchId, e.id)}>{e.fullName}</Button>)}
    </fieldset>}
    {(saving || loading) && <p role="status">{t(saving ? 'saving' : 'loading')}</p>}
    {pending && !saving && <Button className={primary} data-agent-confirm={t('retrySame')}
      onClick={() => send(pending)}>{t('retrySame')}</Button>}
    {selection && !locked && <div className="grid min-w-0 gap-3">
      <p>{t('businessDay')} · <bdi>{format.formatCivilDate(selection.businessDate)} · {selection.timeZone}</bdi></p>
      {!selection.allowedActions.length && <p>{t('assistance')}</p>}
      {selection.allowedActions.map(value => <Button key={value} className={optionClass} aria-pressed={action === value}
        onClick={() => setAction(value)}>{t(value)}</Button>)}
      {action && <>
        <Field className="grid gap-1">
          <FieldLabel>{t('reason')}</FieldLabel>
          <Textarea className="min-h-24 w-full rounded-lg border border-slate-500 p-3" required value={reason} onValueChange={setReason} />
          <FieldDescription>{t('reasonLimit')} <bdi>{count}/500</bdi></FieldDescription>
        </Field>
        <Button className={optionClass} aria-pressed={time === undefined} onClick={() => setTime(undefined)}>{t('now')}</Button>
        <Button className={optionClass} aria-pressed={time !== undefined} onClick={() => { setTime(''); setChoice('') }}>{t('earlier')}</Button>
        {time !== undefined && <Field className="grid gap-1">
          <FieldLabel>{t('time')}</FieldLabel>
          <Input className={button} dir="ltr" type="time" value={time} onValueChange={value => { setTime(value); setChoice('') }} />
          {time && !options.length && <FieldDescription>{t('invalidTime')}</FieldDescription>}
        </Field>}
        {options.length > 1 && <>
          <p>{t('ambiguous')}</p>
          {options.map(instant => <Button key={instant} className={optionClass} aria-pressed={instant === choice}
            onClick={() => setChoice(instant)}><bdi>{new Intl.DateTimeFormat('en-GB', {
              timeZone: selection.timeZone, timeZoneName: 'longOffset', hour: '2-digit', minute: '2-digit',
            }).format(new Date(instant))}</bdi></Button>)}
        </>}
        <p>{person?.fullName} · {selectedBranch && branchLabel(selectedBranch, locale)} · {t(action)}</p>
        <Button className={primary} disabled={!valid} data-agent-confirm={t('confirmCorrection')}
          onClick={() => send(submission({ action, branchId, employeeUserId, reason: reason.trim(), occurredAt,
            expectedAttendanceId: action === 'clock_out' ? selection.expectedAttendanceId : undefined }))}>
          {t('confirmCorrection')}
        </Button>
      </>}
    </div>}
    <Button className={button} disabled={saving} onClick={() => load(branches ? branchId : '', employees ? employeeUserId : '')}>
      {t('refreshSelection')}
    </Button>
  </section>
}
