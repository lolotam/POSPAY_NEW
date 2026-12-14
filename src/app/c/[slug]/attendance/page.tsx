'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@ui-sdk/react/button'
import { useLocale, useTranslations } from 'next-intl'
import { AttendanceScanner } from '@/components/attendance/AttendanceScanner'
import { branchLabel, button, primary, type Branch } from '@/components/attendance/presentation'
import { useFormatting } from '@/hooks/useFormatting'

type Confirmation = { action: 'clock_in' | 'clock_out'; branch: Branch; localDate: string; localTime: string; timeZone: string }
type Status = {
  status: 'clocked_in' | 'clocked_out' | 'assistance_required'
  allowedActions: Confirmation['action'][]
  eligibleBranches: Branch[]
  openAttendance?: { id: string; branch: Branch } | null
  latestAction?: Omit<Confirmation, 'branch'> & { branchName: string; branchNameAr: string | null; branchCode: string }
}
type Problem = 'invalid' | 'expired' | 'used' | 'duplicate' | 'assistance' | 'access' | 'limited' | 'service' | 'offline' | 'unknown' | 'missing' | 'changed' | 'mismatch'

function errorFor(code: string, status: number): Problem {
  if (status === 429) return 'limited'
  if ([401, 403, 404].includes(status)) return 'access'
  switch (code) {
    case 'QR_EXPIRED': case 'QR_NOT_CURRENT': return 'expired'
    case 'INVALID_QR': return 'invalid'
    case 'ASSISTANCE_REQUIRED': return 'assistance'
    case 'ALREADY_CLOCKED_IN': return 'duplicate'
    case 'WINDOW_ALREADY_USED': return 'used'
    case 'NO_OPEN_ATTENDANCE': return 'missing'
    case 'ATTENDANCE_CHANGED': case 'INVALID_CHRONOLOGY': return 'changed'
    case 'BRANCH_MISMATCH': return 'mismatch'
    default: return 'service'
  }
}

export default function AttendancePage() {
  const t = useTranslations('staff.attendance')
  const locale = useLocale()
  const format = useFormatting()
  const [status, setStatus] = useState<Status>()
  const [branchId, setBranchId] = useState('')
  const [intent, setIntent] = useState<{ action: Confirmation['action']; branchId: string; expectedAttendanceId?: string }>()
  const [saving, setSaving] = useState(false)
  const [confirmed, setConfirmed] = useState<Confirmation>()
  const [problem, setProblem] = useState<Problem>()
  const [seconds, setSeconds] = useState(0)
  const read = useRef<AbortController | null>(null)
  const sending = useRef(false)
  const cancel = useCallback(() => setIntent(undefined), [])
  const refresh = useCallback(async () => {
    cancel()
    read.current?.abort()
    const controller = new AbortController()
    read.current = controller
    setStatus(undefined)
    setProblem(undefined)
    setBranchId('')
    try {
      const response = await fetch('/api/my/attendance', { cache: 'no-store', signal: controller.signal })
      const data = await response.json()
      if (controller.signal.aborted) return
      if (response.ok) setStatus(data)
      else setProblem(errorFor(data.code, response.status))
    } catch {
      if (!controller.signal.aborted) setProblem(navigator.onLine ? 'service' : 'offline')
    }
  }, [cancel])
  useEffect(() => {
    void refresh()
    return () => read.current?.abort()
  }, [refresh])
  const submit = useCallback(async (token: string) => {
    if (!intent || sending.current) return
    cancel()
    if (!navigator.onLine) return setProblem('offline')
    sending.current = true
    setSaving(true)
    setConfirmed(undefined)
    setProblem(undefined)
    try {
      const response = await fetch('/api/attendance/clock', {
        method: 'POST', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ ...intent, token }),
      })
      const data = await response.json()
      if (response.ok) {
        setConfirmed(data)
        await refresh()
      } else {
        setSeconds(Number(response.headers.get('Retry-After')) || 60)
        setProblem(errorFor(data.code, response.status))
      }
    } catch {
      setStatus(undefined)
      setProblem('unknown')
    } finally {
      setSaving(false)
      sending.current = false
    }
  }, [intent, cancel, refresh])
  const label = (b: Pick<Branch, 'name' | 'nameAr' | 'code'>) => branchLabel(b, locale)
  const latest = status?.latestAction
  const open = status?.openAttendance
  const options = open ? [open.branch] : status?.eligibleBranches ?? []
  const selected = options.find(b => b.id === branchId)
  const action = status?.allowedActions[0]
  const local = (data: Omit<Confirmation, 'branch'>) =>
    <bdi>{format.formatCivilDate(data.localDate)} · {format.formatWallTime(data.localTime.slice(0, 8))} · {data.timeZone}</bdi>

  return <section className="mx-auto max-w-lg space-y-5 break-words px-2 py-6 text-start">
    <h1 className="text-2xl font-bold">{t('title')}</h1>
    {confirmed && <div role="status" className="rounded-xl bg-teal-50 p-4 text-teal-950">
      <strong>{t('success')} · {t(confirmed.action)}</strong>
      <p>{label(confirmed.branch)}</p>{local(confirmed)}
    </div>}
    {problem && <p role="alert">{problem === 'limited' ? t('limited', { seconds: String(seconds) }) : t(problem)}</p>}
    {saving ? <p role="status">{t('saving')}</p> : intent ? <>
      <h2>{t(intent.action)} · {selected && label(selected)}</h2>
      <AttendanceScanner onScan={submit} onCancel={cancel} onRefresh={refresh} />
    </> : <>
      {!status && !problem && <p>{t('loading')}</p>}
      {status && <h2 className="text-xl font-medium">{t(status.status === 'assistance_required' ? 'assistance' : status.status)}</h2>}
      {latest && <div className="space-y-1 rounded-xl border p-4">
        <h3>{t('latest')} · {t(latest.action)}</h3>
        <p>{label({ name: latest.branchName, nameAr: latest.branchNameAr, code: latest.branchCode })}</p>
        {local(latest)}
      </div>}
      {status?.status === 'clocked_out' && !options.length && <p>{t('empty')}</p>}
      {action && (action === 'clock_in' ? !open : !!open) && <fieldset className="grid min-w-0 gap-2">
        <legend className="mb-2 font-semibold">{t('confirm')}</legend>
        {options.map(b => <Button key={b.id} className={button + ' text-start aria-pressed:bg-teal-800 aria-pressed:text-white'}
          aria-pressed={branchId === b.id} onClick={() => setBranchId(b.id)}>{label(b)}</Button>)}
        <Button className={primary} disabled={!selected} data-agent-confirm={t(action)}
          onClick={() => { setProblem(undefined); setConfirmed(undefined); setIntent({ action, branchId, expectedAttendanceId: open?.id }) }}>{t(action)}</Button>
      </fieldset>}
      <Button className={button} onClick={refresh}>{t('refresh')}</Button>
    </>}
  </section>
}
