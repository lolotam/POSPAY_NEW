'use client'

import { Button } from '@ui-sdk/react/button'
import { useTranslations } from 'next-intl'
import type { SettingsChange } from '@/lib/validation/schemas/attendance'
import { button, type Branch } from './presentation'

type Seconds = 30 | 45 | 60
export type Config = {
  allowedSeconds: Seconds[]
  tenantDefaultSeconds: Seconds
  canEditTenantDefault: boolean
  branches: (Branch & { overrideSeconds: Seconds | null; effectiveSeconds: Seconds })[]
}

export function AttendanceRotationSettings({ config, branchId, busy, onSave }: {
  config: Config; branchId: string; busy: boolean; onSave: (change: SettingsChange) => Promise<void>
}) {
  const t = useTranslations('staff.attendance')
  const selected = config.branches.find(b => b.id === branchId)
  function choices(scope: 'tenant' | 'branch', current: Seconds | null) {
    const label = t(scope === 'tenant' ? 'tenant' : 'override')
    return <fieldset className="min-w-0 space-y-2">
      <legend className="font-medium">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {config.allowedSeconds.map(rotationSeconds => {
          const duration = t('duration', { seconds: String(rotationSeconds) })
          return <Button key={rotationSeconds} className={button + ' aria-pressed:bg-teal-800 aria-pressed:text-white'}
            disabled={busy} aria-pressed={rotationSeconds === current} aria-label={label + ' · ' + duration}
            data-agent-confirm={label + ' · ' + duration}
            onClick={() => onSave(scope === 'tenant' ? { scope, rotationSeconds } : { scope, branchId, rotationSeconds })}>
            {duration}
          </Button>
        })}
      </div>
    </fieldset>
  }
  return <section className="space-y-4 rounded-xl border p-4">
    <p>{t('next')}</p>
    {config.canEditTenantDefault ? choices('tenant', config.tenantDefaultSeconds)
      : <p>{t('operator')} {t('tenant')} · {t('duration', { seconds: String(config.tenantDefaultSeconds) })}</p>}
    {selected && <>
      {choices('branch', selected.overrideSeconds)}
      {selected.overrideSeconds === null
        ? <p>{t('inherits')} · {t('duration', { seconds: String(selected.effectiveSeconds) })}</p>
        : <Button disabled={busy} className={button} data-agent-confirm={t('inherit')}
          onClick={() => onSave({ scope: 'branch', branchId, inherit: true })}>{t('inherit')}</Button>}
    </>}
  </section>
}
