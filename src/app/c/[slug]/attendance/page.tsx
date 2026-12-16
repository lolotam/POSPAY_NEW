'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Button } from '@ui-sdk/react/button'
import { useLocale, useTranslations } from 'next-intl'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useAttendanceNavigation } from '@/components/attendance/navigation'
import { AttendanceScanner } from '@/components/attendance/AttendanceScanner'
import { branchLabel, button, primary, type Branch } from '@/components/attendance/presentation'
import { AttendanceStatus, LocalEvidence, type Confirmation, type Status } from '@/components/attendance/AttendanceStatus'
import { postAttendance, submission, type Submission } from '@/components/attendance/submission'

import type { Reading } from '@/lib/validation/schemas/attendance'

type Problem = 'invalid' | 'expired' | 'used' | 'duplicate' | 'assistance' | 'access' | 'limited' | 'service' |
  'offline' | 'unknown' | 'missing' | 'changed' | 'mismatch' | 'conflict' | 'outsideArea' | 'areaUnset' |
  'locationDenied' | 'locationUnavailable' | 'locationTime' | 'locationAccuracy'

function errorFor(code: string, status: number): Problem {
  if (code === 'OUTSIDE_AREA') return 'outsideArea'
  if (status === 429) return 'limited'
  if ([401, 403, 404].includes(status)) return 'access'
  switch (code) {
    case 'LOCATION_TIME': return 'locationTime'
    case 'LOCATION_ACCURACY': return 'locationAccuracy'
    case 'LOCATION_REQUIRED': case 'LOCATION_INVALID': return 'locationUnavailable'
    case 'AREA_UNSET': return 'areaUnset'
    case 'IDEMPOTENCY_CONFLICT': return 'conflict'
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

function IneligibleNotice() {
  const t = useTranslations('staff.attendance')
  const company = useCompany()
  const flags = useAttendanceNavigation(company, true)
  // The status endpoint also returns ATTENDANCE_INELIGIBLE for an unresolved actor.
  if (flags === undefined && company.userId) return <p role="status">{t('loading')}</p>
  if (flags?.personal !== false) return <p role="alert">{t('access')}</p>

  const base = `/c/${company.tenantSlug}/attendance`
  const link = button + ' inline-flex items-center'
  return <>
    <p role="alert">{t('profileRequired')}</p>
    {(flags.settings || flags.management) && <nav className="flex flex-wrap gap-2">
      {flags.settings && <Button className={link} render={<Link href={base + '/settings'} />}>{t('policyTitle')}</Button>}
      {flags.management && <>
        <Button className={link} render={<Link href={base + '/roster'} />}>{t('roster.manage')}</Button>
        <Button className={link} render={<Link href={base + '/results'} />}>{t('results.manage')}</Button>
      </>}
    </nav>}
  </>
}

export default function AttendancePage() {
  const t = useTranslations('staff.attendance')
  const locale = useLocale()
  const [pending, setPending] = useState<Submission>()
  const [recovered, setRecovered] = useState(false)
  const [status, setStatus] = useState<Status>()
  const [branchId, setBranchId] = useState('')
  const [intent, setIntent] = useState<{ action: Confirmation['action']; branchId: string; expectedAttendanceId?: string }>()
  const [saving, setSaving] = useState(false)
  const [confirmed, setConfirmed] = useState<Confirmation>()
  const [problem, setProblem] = useState<Problem | 'ineligible'>()
  const [seconds, setSeconds] = useState(0)
  const read = useRef<AbortController | null>(null)
  const sending = useRef(false)
  const [locating, setLocating] = useState(false)
  const stopLocation = useRef<(() => void) | null>(null)
  const cancel = useCallback(() => {
    stopLocation.current?.()
    setLocating(false)
    setIntent(undefined)
  }, [])
  const refresh = useCallback(async (keepConfirmation = false) => {
    cancel()
    setPending(undefined)
    if (!keepConfirmation) setConfirmed(undefined)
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
      else {
        setConfirmed(undefined)
        setProblem(response.status === 403 && data.code === 'ATTENDANCE_INELIGIBLE'
          ? 'ineligible' : errorFor(data.code, response.status))
      }
    } catch {
      if (!controller.signal.aborted) setProblem(navigator.onLine ? 'service' : 'offline')
    }
  }, [cancel])
  useEffect(() => {
    void refresh()
    const hidden = () => { if (document.hidden) cancel() }
    document.addEventListener('visibilitychange', hidden)
    window.addEventListener('pagehide', cancel)
    return () => {
      read.current?.abort()
      stopLocation.current?.()
      document.removeEventListener('visibilitychange', hidden)
      window.removeEventListener('pagehide', cancel)
    }
  }, [refresh, cancel])
  const send = useCallback(async (request: Submission, reading?: Reading) => {
    if (sending.current) return
    if (!navigator.onLine) return setProblem('offline')
    sending.current = true
    const controller = new AbortController()
    read.current = controller
    setSaving(true)
    setConfirmed(undefined)
    setProblem(undefined)
    try {
      const { response, data, replay } = await postAttendance('/api/attendance/clock', request, controller.signal, reading)
      if (controller.signal.aborted) return
      setPending(undefined)
      if (response.ok) {
        setRecovered(replay)
        setConfirmed(data)
        await refresh(true)
      } else {
        if ([401, 403, 404, 409, 422].includes(response.status)) setStatus(undefined)
        setSeconds(Number(response.headers.get('Retry-After')) || 60)
        setProblem(errorFor(data.code, response.status))
      }
    } catch {
      if (controller.signal.aborted) return
      setPending(request)
      setStatus(undefined)
      setProblem('unknown')
    } finally {
      setSaving(false)
      sending.current = false
    }
  }, [refresh])
  const submit = useCallback((token: string) => {
    if (!intent || sending.current || stopLocation.current) return
    setIntent(undefined)
    if (document.hidden) return
    if (!navigator.geolocation) return setProblem('locationUnavailable')
    setLocating(true)
    const geo = navigator.geolocation
    let watch: number | undefined
    const stop = () => {
      stopLocation.current = null
      clearTimeout(timeout)
      if (watch !== undefined) geo.clearWatch(watch)
    }
    const fail = (error?: GeolocationPositionError) => {
      if (stopLocation.current !== stop) return
      cancel()
      setProblem(error?.code === 1 ? 'locationDenied' : 'locationUnavailable')
    }
    const timeout = setTimeout(fail, 10000)
    stopLocation.current = stop
    try {
      watch = geo.watchPosition(({ coords, timestamp }) => {
        if (stopLocation.current !== stop) return
        if (document.hidden) return cancel()
        const observed = new Date(timestamp)
        if (!Number.isFinite(observed.getTime())) return fail()
        cancel()
        void send(submission({ ...intent, token }), {
          latitude: coords.latitude, longitude: coords.longitude,
          accuracyM: coords.accuracy, observedAt: observed.toISOString(),
        })
      }, fail, { maximumAge: 0, enableHighAccuracy: true, timeout: 10000 })
      if (stopLocation.current !== stop) geo.clearWatch(watch)
    } catch { fail() }
  }, [intent, cancel, send])
  const label = (b: Pick<Branch, 'name' | 'nameAr' | 'code'>) => branchLabel(b, locale)
  const open = status?.openAttendance
  const options = open ? [open.branch] : status?.eligibleBranches ?? []
  const selected = options.find(b => b.id === branchId)
  const action = status?.allowedActions[0]

  return <section className="mx-auto max-w-lg space-y-5 break-words px-2 py-6 text-start">
    <h1 className="text-2xl font-bold">{t('title')}</h1>
    {confirmed && <div role="status" className="rounded-xl bg-teal-50 p-4 text-teal-950">
      <strong>{t(recovered ? 'recovered' : 'success')} · {t(confirmed.action)}</strong>
      <p>{label(confirmed.branch)}</p><LocalEvidence data={confirmed} />
    </div>}
    {problem === 'ineligible' ? <IneligibleNotice /> : problem && <p role="alert">
      {problem === 'limited' ? t('limited', { seconds: String(seconds) }) : t(problem)}
    </p>}
    {saving ? <p role="status">{t('saving')}</p> : locating ? <>
      <p role="status">{t('locating')}</p>
      <Button className={button} onClick={cancel}>{t('cancel')}</Button>
    </> : intent ? <>
      <h2>{t(intent.action)} · {selected && label(selected)}</h2>
      <AttendanceScanner onScan={submit} onCancel={cancel} onRefresh={() => refresh()} />
    </> : pending ? <div className="flex flex-wrap gap-2">
      <Button className={primary} data-agent-confirm={t('retrySame')} onClick={() => send(pending)}>{t('retrySame')}</Button>
      <Button className={button} onClick={() => refresh()}>{t('refresh')}</Button>
    </div> : <AttendanceStatus status={status} loading={!status && !problem} refresh={() => refresh()}>
      {action && (action === 'clock_in' ? !open : !!open) && <fieldset className="grid min-w-0 gap-2">
        <legend className="mb-2 font-semibold">{t('confirm')}</legend>
        <p className="text-sm">{t('locationHelp')}</p>
        {options.map(b => <Button key={b.id} className={button + ' text-start aria-pressed:bg-teal-800 aria-pressed:text-white'}
          aria-pressed={branchId === b.id} onClick={() => setBranchId(b.id)}>{label(b)}</Button>)}
        <Button className={primary} disabled={!selected} data-agent-confirm={t(action)}
          onClick={() => { setProblem(undefined); setConfirmed(undefined); setIntent({ action, branchId, expectedAttendanceId: open?.id }) }}>{t(action)}</Button>
      </fieldset>}
    </AttendanceStatus>}
  </section>
}
