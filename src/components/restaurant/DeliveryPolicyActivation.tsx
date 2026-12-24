'use client'

import { useFormatter, useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Switch, SwitchThumb } from '@ui-sdk/react/switch'
import { RefreshCw } from 'lucide-react'
import { button, primary } from '@/components/attendance/presentation'

interface DeliveryPolicyActivationProps {
  branch: { id: string; name: string; nameAr: string | null; code: string }
  timeZone: string | null
  revision: number
  isActive: boolean
  activatedAt: string | null
  intendedActive: boolean
  onIntendedActiveChange: (next: boolean) => void
  saving: boolean
  conflict: boolean
  notice: string | null
  noticeTone: 'status' | 'alert'
  serverMessage: string | null
  onSave: () => void
  onReload: () => void
}

export function DeliveryPolicyActivation({
  branch,
  timeZone,
  revision,
  isActive,
  activatedAt,
  intendedActive,
  onIntendedActiveChange,
  saving,
  conflict,
  notice,
  noticeTone,
  serverMessage,
  onSave,
  onReload,
}: DeliveryPolicyActivationProps) {
  const t = useTranslations('restaurant.deliverySettings')
  const format = useFormatter()

  function formattedDate(value: string): string {
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return value
    return format.dateTime(date, { dateStyle: 'medium', timeStyle: 'short' })
  }

  const saveLabel =
    intendedActive && !isActive
      ? t('saveAndActivate')
      : !intendedActive && isActive
        ? t('saveAndDeactivate')
        : t('save')

  return (
    <section className="grid min-w-0 gap-3 rounded-xl border border-pp-border bg-pp-surface p-3">
      <header className="grid min-w-0 gap-1">
        <h2 className="text-lg font-semibold">{t('activationTitle')}</h2>
        <p className="text-sm text-pp-fg-soft">{t('activationHelp')}</p>
      </header>
      <dl className="grid min-w-0 gap-2 text-sm sm:grid-cols-2">
        <div className="min-w-0">
          <dt className="text-pp-fg-soft">{t('branch')}</dt>
          <dd className="break-words">
            <bdi>{branch.name}</bdi> · <bdi>{branch.code}</bdi>
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-pp-fg-soft">{t('timeZone')}</dt>
          <dd className="break-words">
            {timeZone ? <bdi>{timeZone}</bdi> : t('timeZoneMissing')}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-pp-fg-soft">{t('status')}</dt>
          <dd>
            {isActive ? (
              <span>
                {t('statusActive')}
                {activatedAt ? ` · ${t('activatedAt', { date: formattedDate(activatedAt) })}` : ''}
              </span>
            ) : (
              <span>{t('statusInactive')}</span>
            )}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-pp-fg-soft">{t('revisionLabel')}</dt>
          <dd>
            <bdi>{t('revision', { revision })}</bdi>
          </dd>
        </div>
      </dl>
      <div className="flex min-h-[44px] items-center gap-2 text-sm">
        <Switch
          checked={intendedActive}
          onCheckedChange={onIntendedActiveChange}
          disabled={saving}
          aria-label={t('activatePolicy')}
          className="min-h-[44px] min-w-[44px]"
        >
          <SwitchThumb />
        </Switch>
        <span>{t('activatePolicy')}</span>
      </div>
      {notice && (
        <p
          role={noticeTone}
          className={
            noticeTone === 'alert'
              ? 'rounded-lg border border-pp-danger bg-pp-danger-soft p-3 text-sm text-pp-danger'
              : 'rounded-lg border border-pp-success bg-pp-success-soft p-3 text-sm text-pp-success'
          }
        >
          {notice}
        </p>
      )}
      {serverMessage && (
        <p role="alert" className="rounded-lg border border-pp-danger bg-pp-danger-soft p-3 text-sm text-pp-danger">
          {serverMessage}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" className={primary} onClick={onSave} disabled={saving || conflict}>
          {saving ? t('saving') : saveLabel}
        </Button>
        {conflict && (
          <Button
            type="button"
            className={button + ' inline-flex items-center gap-2'}
            onClick={onReload}
            disabled={saving}
          >
            <RefreshCw size={16} aria-hidden />
            {t('reload')}
          </Button>
        )}
      </div>
    </section>
  )
}
