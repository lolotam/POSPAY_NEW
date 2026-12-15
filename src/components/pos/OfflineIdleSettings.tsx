'use client'

import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'

const path = '/api/pos/offline/settings'
const control = 'block w-full min-h-[44px] rounded border border-pp-border bg-pp-surface px-3 text-sm'

export function OfflineIdleSettings() {
  const t = useTranslations('settings.offlineIdle')
  const [company, setCompany] = useState<{ currency: string, revision: string }>()
  const [minutes, setMinutes] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<'saved' | 'failed' | 'stale'>()
  const retry = useRef<{ body: string, key: string } | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    fetch(path, { cache: 'no-store', signal: controller.signal }).then(async response => {
      if (!response.ok) throw Error('Settings unavailable')
      const data = await response.json()
      if (!controller.signal.aborted) {
        setCompany(data)
        setMinutes(String(data.idleMinutes))
      }
    }).catch(() => { if (!controller.signal.aborted) setNotice('failed') })
    return () => controller.abort()
  }, [])

  async function save() {
    if (!company || busy) return
    setBusy(true)
    setNotice(undefined)
    try {
      const body = JSON.stringify({
        expectedRevision: company.revision, currency: company.currency, idleMinutes: Number(minutes), reason: reason.trim(),
      })
      if (retry.current?.body !== body) retry.current = { body, key: crypto.randomUUID() }
      const response = await fetch(path, {
        method: 'PUT', body, headers: { 'Content-Type': 'application/json', 'Idempotency-Key': retry.current.key },
      })
      if (!response.ok) return setNotice(response.status === 409 ? 'stale' : 'failed')
      setCompany(await response.json())
      setReason('')
      retry.current = null
      setNotice('saved')
    } catch {
      setNotice('failed')
    } finally {
      setBusy(false)
    }
  }

  return <div className="min-w-0 space-y-3">
    {company && <>
      <Field>
        <FieldLabel>{t('minutes')}</FieldLabel>
        <Input type="number" dir="ltr" min={1} step={1} value={minutes} onValueChange={setMinutes} disabled={busy} className={control} />
      </Field>
      <Field>
        <FieldLabel>{t('reason')}</FieldLabel>
        <Input value={reason} maxLength={500} onValueChange={setReason} disabled={busy} className={control} />
      </Field>
      <Button type="button" onClick={save} className="min-h-[44px] rounded bg-pp-accent px-4 text-pp-accent-fg"
        disabled={busy || !reason.trim() || !/^[1-9]\d*$/.test(minutes) || Number(minutes) > 2147483647 || notice === 'stale'}>
        {t('save')}
      </Button>
    </>}
    <p role="status" className="text-sm">{notice && t(notice)}</p>
  </div>
}
