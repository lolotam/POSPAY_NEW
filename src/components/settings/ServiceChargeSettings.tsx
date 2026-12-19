'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Check } from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { usePermissionsPending, useResolvedPermission } from '@/hooks/usePermission'
import { parseServicePercentage } from '@/lib/pos/restaurant-service-charge'
import { touchCheckbox, touchCheckboxMark } from '@/components/ui/touch-target'

type Policy = {
  enabled: boolean
  percentage: string
  rateBps: number
  revision: string
  updatedAt: string | null
}

type Notice = 'saved' | 'failed' | 'stale' | 'invalid' | 'forbidden'

const path = '/api/tenant/service-charge'
const control = 'block w-full min-h-[44px] rounded border border-pp-border bg-pp-surface px-3 text-sm'

/**
 * Restaurant service charge policy controls (station 5.2, US1).
 *
 * The controls fail closed: the server-resolved effective manageSettings
 * permission gates every write and the pending/unknown state keeps them
 * disabled. The defaults are read from the server, never assumed.
 */
export function ServiceChargeSettings() {
  const t = useTranslations('settings.serviceCharge')
  const canManage = useResolvedPermission('manageSettings')
  const pending = usePermissionsPending()
  const [policy, setPolicy] = useState<Policy | null>(null)
  const [enabled, setEnabled] = useState(false)
  const [percentage, setPercentage] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [notice, setNotice] = useState<Notice>()

  useEffect(() => {
    const controller = new AbortController()
    fetch(path, { cache: 'no-store', signal: controller.signal }).then(async response => {
      if (!response.ok) throw Error('Settings unavailable')
      const data = await response.json() as Policy
      if (controller.signal.aborted) return
      setPolicy(data)
      setEnabled(data.enabled)
      setPercentage(data.rateBps > 0 ? data.percentage : '')
    }).catch(() => {
      if (!controller.signal.aborted) setNotice('failed')
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [])

  async function save() {
    if (!policy || busy || !canManage) return
    const parsed = enabled ? parseServicePercentage(percentage.trim()) : { ok: true as const }
    if (!parsed.ok) {
      setNotice('invalid')
      return
    }
    setBusy(true)
    setNotice(undefined)
    try {
      const response = await fetch(path, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled,
          ...(enabled ? { percentage: percentage.trim() } : {}),
          expectedRevision: policy.revision,
        }),
      })
      if (!response.ok) {
        const answer = await response.json().catch(() => null) as { code?: string } | null
        if (response.status === 409) setNotice('stale')
        else if (answer?.code === 'SERVICE_CHARGE_RATE_INVALID') setNotice('invalid')
        else if (response.status === 403) setNotice('forbidden')
        else setNotice('failed')
        return
      }
      const next = await response.json() as Policy
      setPolicy(next)
      setEnabled(next.enabled)
      setPercentage(next.rateBps > 0 ? next.percentage : '')
      setNotice('saved')
    } catch {
      setNotice('failed')
    } finally {
      setBusy(false)
    }
  }

  const locked = !canManage || pending || busy || loading
  return <div className="min-w-0 space-y-3">
    <p className="text-sm text-pp-fg-soft">{t('description')}</p>
    <div className="flex items-start gap-3">
      <Checkbox
        id="service-charge-enabled"
        checked={enabled}
        onCheckedChange={(value) => setEnabled(value === true)}
        disabled={locked}
        className={`mt-0.5 ${touchCheckbox}`}
        data-testid="service-charge-enabled"
      >
        <CheckboxIndicator className={touchCheckboxMark}>
          <Check size={12} className="size-[12px]" aria-hidden="true" />
        </CheckboxIndicator>
      </Checkbox>
      <div className="flex flex-col gap-0.5">
        <label htmlFor="service-charge-enabled" className="text-sm font-medium text-pp-fg-soft">
          {t('enabledLabel')}
        </label>
        <span className="text-xs text-pp-fg-muted">{t('enabledHint')}</span>
      </div>
    </div>
    <Field>
      <FieldLabel>{t('percentageLabel')}</FieldLabel>
      <Input
        inputMode="decimal"
        dir="ltr"
        value={percentage}
        maxLength={6}
        onValueChange={setPercentage}
        disabled={locked || !enabled}
        className={control}
        data-testid="service-charge-percentage"
        aria-describedby="service-charge-percentage-hint"
      />
      <p id="service-charge-percentage-hint" className="text-xs text-pp-fg-muted">{t('percentageHint')}</p>
    </Field>
    <Button
      type="button"
      onClick={save}
      className="min-h-[44px] rounded bg-pp-accent px-4 text-pp-accent-fg"
      disabled={locked || !policy}
      data-testid="service-charge-save"
    >
      {busy ? t('saving') : t('save')}
    </Button>
    {!canManage && !pending && <p className="text-sm text-pp-fg-muted">{t('forbidden')}</p>}
    <p role="status" data-testid="service-charge-status" className="text-sm">
      {notice && t(notice)}
    </p>
  </div>
}
