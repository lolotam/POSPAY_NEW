'use client'

import { useEffect, useState } from 'react'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { useTranslations } from 'next-intl'
import { button, primary, touchTarget, type AttendanceKey } from './presentation'
import { submission, type Submission } from './submission'

type Policy = {
  owner: boolean
  version: number
  graceMinutes: number | null
  lookbackDays?: number | null
  people?: { id: string; name: string }[]
}
type Grant = { version: number; enabled: boolean; roleGranted: boolean; effective: boolean }
type Pending = Submission & { userId?: string }
/** The notices of this screen, each one mapped to a key of `staff.attendance`. */
const notices = {
  service: 'service',
  access: 'access',
  policySaved: 'policySaved',
  policyStale: 'policyStale',
  policyUnconfirmed: 'policyUnconfirmed',
} as const satisfies Record<string, AttendanceKey>
type Notice = keyof typeof notices

const policyUrl = '/api/attendance/policy'
const grantsUrl = '/api/attendance/past-grants'

export function AttendancePolicy() {
  const t = useTranslations('staff.attendance')
  const [policy, setPolicy] = useState<Policy>()
  const [grant, setGrant] = useState<Grant>()
  const [userId, setUserId] = useState('')
  const [message, setMessage] = useState<Notice | ''>('')
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<Pending>()
  const [revision, refresh] = useState(0)
  const [grace, setGrace] = useState('')
  const [days, setDays] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      const response = await fetch(userId ? grantsUrl + '?userId=' + encodeURIComponent(userId) : policyUrl,
        { cache: 'no-store', signal: controller.signal })
      if (controller.signal.aborted) return
      if (!response.ok) {
        if (response.status === 403 || response.status === 401) setPolicy(undefined)
        setMessage(response.status >= 500 ? 'service' : 'access')
        return
      }
      const data = await response.json()
      if (controller.signal.aborted) return
      if (userId) setGrant(data)
      else {
        setPolicy(data)
        setGrace(String(data.graceMinutes ?? ''))
        setDays(String(data.lookbackDays ?? ''))
      }
    }
    load().catch(() => { if (!controller.signal.aborted) setMessage('service') })
    return () => controller.abort()
  }, [revision, userId])

  async function save(intent: Pending) {
    setBusy(true)
    setMessage('')
    try {
      const res = await fetch(intent.userId ? grantsUrl : policyUrl, {
        method: 'PUT', cache: 'no-store', body: intent.body,
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': intent.key },
      })
      if (res.status >= 500) throw new Error('Unconfirmed')
      const body = await res.json()
      setPending(undefined)
      if (res.status === 403 || res.status === 401) {
        setPolicy(undefined)
        setMessage('access')
        return
      }
      setMessage(res.ok ? 'policySaved' : body.code === 'STALE_VERSION' ? 'policyStale' : 'service')
      if (intent.userId) setGrant(undefined)
      else {
        setPolicy(undefined)
        setUserId('')
        setGrant(undefined)
      }
      refresh(n => n + 1)
    } catch {
      setPending(intent)
      setMessage('policyUnconfirmed')
    } finally { setBusy(false) }
  }

  const disabled = busy || !!pending
  function setting(field: 'graceMinutes' | 'lookbackDays', value: string, update: (v: string) => void) {
    const label = t(field)
    const saveLabel = t(field === 'graceMinutes' ? 'saveGrace' : 'saveDays')
    const valid = /^\d+$/.test(value) && Number(value) <= 2147483647
    return <div className="space-y-2 rounded-xl border p-4">
      <label className="block font-medium" htmlFor={field}>{label}</label>
      <p className="text-sm">{t(field === 'graceMinutes' ? 'graceHelp' : 'daysHelp')}</p>
      <div className="flex flex-wrap gap-3">
        <Input id={field} aria-label={label} inputMode="numeric" dir="ltr" value={value}
          className={touchTarget + ' w-36 rounded-lg border border-slate-500 px-3'} onValueChange={update}
          disabled={disabled} placeholder={t('unset')} />
        <Button className={primary} disabled={!valid || disabled} data-agent-confirm={saveLabel}
          onClick={() => save(submission({ expectedVersion: policy?.version, [field]: Number(value) }))}>
          {saveLabel}
        </Button>
      </div>
    </div>
  }

  return <main className="mx-auto max-w-3xl space-y-4 p-4">
    <h1 className="text-xl font-semibold">{t('policyTitle')}</h1>
    <p aria-live="polite">{message ? t(notices[message]) : !policy ? t('loading') : ''}</p>
    {pending && <Button className={button} disabled={busy} onClick={() => save(pending)}>{t('retry')}</Button>}
    {policy && <>
      {setting('graceMinutes', grace, setGrace)}
      {policy.owner && <>
        {setting('lookbackDays', days, setDays)}
        <section className="space-y-3 rounded-xl border p-4">
          <h2 className="font-semibold">{t('pastGrant')}</h2>
          <p>{t('grantHelp')}</p>
          <div className="flex max-h-60 flex-wrap gap-2 overflow-y-auto">
            {policy.people?.map(person => <Button key={person.id} disabled={disabled}
              className={button + ' break-all aria-pressed:bg-teal-800 aria-pressed:text-white'}
              aria-pressed={userId === person.id} onClick={() => {
                if (userId !== person.id) {
                  setMessage('')
                  setGrant(undefined)
                  setUserId(person.id)
                }
              }}>{person.name}</Button>)}
          </div>
          {userId && grant && <>
            <p>{t('roleGrant')} · {t(grant.roleGranted ? 'allowed' : 'notAllowed')}</p>
            <p>{t('effectiveGrant')} · {t(grant.effective ? 'allowed' : 'notAllowed')}</p>
            <Button className={primary} data-agent-confirm={t('pastGrant')} disabled={disabled}
              onClick={() => save({ ...submission({ expectedVersion: grant.version, userId, enabled: !grant.enabled }), userId })}>
              {t(grant.enabled ? 'revokeGrant' : 'giveGrant')}
            </Button>
          </>}
        </section>
      </>}
    </>}
  </main>
}
