'use client'

import { useEffect, useRef, useState } from 'react'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { useLocale, useTranslations } from 'next-intl'
import { branchLabel, button, primary, touchTarget, type AttendanceKey, type Branch } from './presentation'
import { submission, type Submission } from './submission'

const url = '/api/attendance/area'
type Fields = { latitude: string; longitude: string; radiusM: string }
type AreaSubmission = Submission & { branchId: string; acknowledgedVersion: number }
const limits = { latitude: [-90, 90], longitude: [-180, 180], radiusM: [25, 500] } as const
const names = Object.keys(limits) as (keyof Fields)[]

/** The notices of this screen, each one mapped to a key of `staff.attendance`. */
const notices = {
  areaMissing: 'areaMissing',
  service: 'service',
  access: 'access',
  policySaved: 'policySaved',
  policyStale: 'policyStale',
  policyUnconfirmed: 'policyUnconfirmed',
} as const satisfies Record<string, AttendanceKey>
type Notice = keyof typeof notices

export function AttendanceArea() {
  const t = useTranslations('staff.attendance')
  const locale = useLocale()
  const [branches, setBranches] = useState<Branch[]>()
  const [branchId, setBranchId] = useState('')
  const [values, setValues] = useState<Fields>()
  const [version, setVersion] = useState(0)
  const [message, setMessage] = useState<Notice | ''>('')
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<AreaSubmission>()
  const [revision, refresh] = useState(0)
  const mountedRef = useRef(true)
  const savedValues = useRef<Fields | undefined>(undefined)
  const loadedAreaRef = useRef<{ branchId: string; version: number; latitude: number; longitude: number; radiusM: number } | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      // The manager picker already returns only enabled, in-scope branches.
      const endpoint = branchId ? url + '?branchId=' + encodeURIComponent(branchId) : '/api/attendance/manager-correction'
      const response = await fetch(endpoint, { cache: 'no-store', signal: controller.signal })
      if (controller.signal.aborted) return
      if (!response.ok) {
        if (response.status >= 500) {
          setMessage('service')
          return
        }
        setBranches(undefined)
        setValues(undefined)
        setPending(undefined)
        setMessage('access')
        return
      }
      const data = await response.json()
      if (controller.signal.aborted) return
      if (!branchId) setBranches(data.branches)
      else if (data.branchId === branchId) {
        const loadedValues = { latitude: String(data.latitude ?? ''), longitude: String(data.longitude ?? ''), radiusM: String(data.radiusM) }
        savedValues.current = loadedValues
        loadedAreaRef.current = {
          branchId, version: data.version,
          latitude: data.latitude == null ? NaN : Number(data.latitude),
          longitude: data.longitude == null ? NaN : Number(data.longitude),
          radiusM: Number(data.radiusM),
        }
        setVersion(data.version)
        setValues(loadedValues)
      }
    }
    load().catch(() => { if (!controller.signal.aborted) setMessage('service') })
    return () => controller.abort()
  }, [branchId, revision])

  async function save(intent: AreaSubmission) {
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch(url, {
        method: 'PUT', cache: 'no-store', body: intent.body,
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': intent.key },
      })
      if (!mountedRef.current) return
      if (response.status >= 500) throw new Error('Unconfirmed')
      if ([401, 403, 404].includes(response.status)) {
        setPending(undefined)
        setBranches(undefined)
        setValues(undefined)
        setMessage('access')
        return
      }
      const data = await response.json().catch(() => null)
      if (!mountedRef.current) return
      if (response.ok) {
        const submitted = JSON.parse(intent.body) as { branchId: string; expectedVersion: number; latitude: number; longitude: number; radiusM: number }
        const loaded = loadedAreaRef.current
        const unchanged = loaded?.branchId === submitted.branchId && loaded.version === submitted.expectedVersion &&
          loaded.latitude === submitted.latitude && loaded.longitude === submitted.longitude && loaded.radiusM === submitted.radiusM
        const validVersion = data?.version === submitted.expectedVersion + 1 ||
          (data?.version === submitted.expectedVersion && unchanged)
        if (!data || data.branchId !== intent.branchId || data.branchId !== submitted.branchId ||
          !Number.isInteger(data.version) || data.version < 1 ||
          data.version !== intent.acknowledgedVersion || !validVersion) {
          throw new Error('Unconfirmed')
        }
      }
      setPending(undefined)
      setValues(undefined)
      if (response.ok || data?.code === 'STALE_VERSION') {
        setMessage(response.ok ? 'policySaved' : 'policyStale')
        refresh(n => n + 1)
      } else setMessage('service')
    } catch {
      if (!mountedRef.current) return
      setPending(intent)
      setMessage('policyUnconfirmed')
    } finally {
      if (mountedRef.current) setBusy(false)
    }
  }

  const disabled = busy || !!pending
  const valid = values && names.every(name => {
    const [min, max] = limits[name]
    const text = values[name].trim()
    return /^-?(?:\d+\.?\d*|\.\d+)$/.test(text) && Number(text) >= min && Number(text) <= max
  })
  return <section className="mx-auto max-w-3xl space-y-3 p-4">
    <h2 className="text-xl font-semibold">{t('areaTitle')}</h2>
    <p>{t('areaHelp')}</p>
    <div className="flex flex-wrap gap-2">
      {branches?.map(branch => <Button key={branch.id} disabled={disabled}
        className={button + ' break-all aria-pressed:bg-teal-800 aria-pressed:text-white'}
        aria-pressed={branch.id === branchId} onClick={() => {
          loadedAreaRef.current = null
          setValues(undefined)
          setMessage('')
          setBranchId(branch.id)
          refresh(n => n + 1)
        }}>{branchLabel(branch, locale)}</Button>)}
    </div>
    {values && version === 0 && <p role="alert"
      className="rounded-xl border border-amber-300 bg-amber-50 p-3 font-medium text-amber-900">{t(notices.areaMissing)}</p>}
    <p aria-live="polite">{message ? t(notices[message]) : !branches || (branchId && !values) ? t('loading')
      : branches.length === 0 ? t('empty') : ''}</p>
    {pending && <Button className={button} disabled={busy} data-agent-confirm={t('saveArea')}
      onClick={() => save(pending)}>{t('retrySame')}</Button>}
    {values && <div className="grid gap-3 rounded-xl border p-4 sm:grid-cols-3">
      {names.map(name => <label key={name} className="grid min-w-0 gap-1">
        {t(name)}
        <Input dir="ltr" aria-label={t(name)} inputMode={name === 'radiusM' ? 'decimal' : 'text'}
          className={touchTarget + ' rounded-lg border border-slate-500 px-3'} disabled={disabled}
          value={values[name]} onValueChange={value => setValues({ ...values, [name]: value })} />
      </label>)}
      <Button className={primary} disabled={disabled || !valid} data-agent-confirm={t('saveArea')}
        onClick={() => {
          const saved = savedValues.current
          const unchanged = version > 0 && saved && names.every(name => Number(values[name]) === Number(saved[name]))
          const intent = submission({ branchId, expectedVersion: version, latitude: Number(values.latitude),
            longitude: Number(values.longitude), radiusM: Number(values.radiusM) })
          return save({ ...intent, branchId, acknowledgedVersion: unchanged ? version : version + 1 })
        }}>{t('saveArea')}</Button>
    </div>}
  </section>
}
