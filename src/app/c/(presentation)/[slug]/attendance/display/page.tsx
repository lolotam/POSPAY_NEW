'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@ui-sdk/react/button'
import { useLocale, useTranslations } from 'next-intl'
import { AttendanceDisplay } from '@/components/attendance/AttendanceDisplay'
import { AttendanceRotationSettings, type Config } from '@/components/attendance/AttendanceRotationSettings'
import { branchLabel, button, primary } from '@/components/attendance/presentation'
import type { SettingsChange } from '@/lib/validation/schemas/attendance'

const url = '/api/attendance/settings'

export default function DisplayPage() {
  const t = useTranslations('staff.attendance')
  const locale = useLocale()
  const [config, setConfig] = useState<Config>()
  const [selection, setSelection] = useState('')
  const [presenting, setPresenting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(url, { cache: 'no-store', signal })
      const data = await response.json()
      if (signal?.aborted) return
      if (response.ok) setConfig(data)
      else { setConfig(undefined); setNotice(t(response.status === 403 ? 'access' : 'service')) }
    } catch {
      if (!signal?.aborted) { setConfig(undefined); setNotice(t('service')) }
    }
  }, [t])
  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  async function save(change: SettingsChange) {
    setBusy(true)
    setNotice('')
    try {
      const response = await fetch(url, { method: 'PUT', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change) })
      setNotice(response.ok ? t('saved') : response.status === 429 ? t('limited', { seconds: response.headers.get('Retry-After') || '60' }) : t('service'))
      await load()
    } catch { setNotice(t('service')) }
    finally { setBusy(false) }
  }
  if (presenting) return <AttendanceDisplay key={selection} branchId={selection}
    onExit={() => { setPresenting(false); setConfig(undefined); setSelection(''); setNotice(''); void load() }} />
  return <main className="mx-auto max-w-xl space-y-5 break-words p-5 text-start">
    <h1 className="text-2xl font-bold">{t('display')}</h1>
    {notice && <p role="status">{notice}</p>}
    {!config ? notice ? <Button className={button} onClick={() => load()}>{t('retry')}</Button> : <p>{t('loading')}</p> : <>
      <p>{config.branches.length ? t('setup') : t('empty')}</p>
      <div className="grid min-w-0 gap-2">
        {config.branches.map(b => <Button key={b.id} className={button + ' text-start aria-pressed:bg-teal-800 aria-pressed:text-white'}
          aria-pressed={b.id === selection} disabled={busy} onClick={() => { setSelection(b.id); setNotice('') }}>
          {branchLabel(b, locale)}
        </Button>)}
        {config.branches.some(b => b.id === selection) && <Button className={primary} disabled={busy}
          onClick={() => setPresenting(true)}>{t('present')}</Button>}
      </div>
      <AttendanceRotationSettings config={config} branchId={selection} busy={busy} onSave={save} />
    </>}
  </main>
}
