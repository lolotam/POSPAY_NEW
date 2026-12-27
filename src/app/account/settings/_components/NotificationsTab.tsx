'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Bell, Loader2, Check } from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Switch, SwitchThumb } from '@ui-sdk/react/switch'
import { toast } from '@/components/ui/toast'

interface NotificationsTabProps {
  notifications: { email: boolean; billing: boolean; security: boolean; marketing: boolean }
  onNotificationsChange: (n: { email: boolean; billing: boolean; security: boolean; marketing: boolean }) => void
}

const NOTIFICATION_ITEMS = ['email', 'billing', 'security', 'marketing'] as const

export function NotificationsTab({ notifications, onNotificationsChange }: NotificationsTabProps) {
  const t = useTranslations('account')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  const handleSave = async () => {
    setSaving(true)
    try {
      const res = await fetch('/api/account/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notifications }),
      })

      if (res.ok) {
        setSaved(true)
        toast.success(t('settings.notifications.saved'))
        setTimeout(() => setSaved(false), 2000)
      } else {
        const data = await res.json()
        toast.error(data.error || t('settings.notifications.saveFailed'))
      }
    } catch {
      toast.error(t('settings.notifications.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div>
      <div className="account-card-header">
        <div className="flex items-center gap-3">
          <span className="account-icon-box bg-pp-success-soft text-pp-success">
            <Bell className="w-4 h-4" />
          </span>
          <div>
            <h2 className="text-pp-lg font-semibold text-pp-fg">{t('settings.notifications.title')}</h2>
            <p className="text-pp-xs text-pp-fg-muted">{t('settings.notifications.subtitle')}</p>
          </div>
        </div>
      </div>
      <div className="p-6 sm:p-8 space-y-4">
        {NOTIFICATION_ITEMS.map((item) => (
          <div
            key={item}
            className="flex items-center justify-between gap-3 p-4 bg-pp-surface-2 border border-pp-border rounded-pp-md"
          >
            <div className="min-w-0">
              <p className="font-medium text-pp-fg">
                {t(`settings.notifications.items.${item}.label`)}
              </p>
              <p className="text-pp-sm text-pp-fg-muted">
                {t(`settings.notifications.items.${item}.description`)}
              </p>
            </div>
            <Switch
              checked={notifications[item]}
              onCheckedChange={(next) =>
                onNotificationsChange({
                  ...notifications,
                  [item]: next === true,
                })
              }
              aria-label={t(`settings.notifications.items.${item}.label`)}
              className="h-7 w-12 shrink-0 min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 rounded-full border-0 p-0.5 bg-pp-surface-3 data-[checked]:bg-pp-primary"
            >
              <SwitchThumb className="h-5 w-5 rounded-full bg-pp-surface shadow data-[checked]:bg-pp-surface" />
            </Switch>
          </div>
        ))}

        {/* The save row closes the form: one clear action at its end. */}
        <div className="flex justify-end border-t border-pp-border pt-4 mt-2">
          <Button
            type="button"
            data-variant="primary"
            onClick={handleSave}
            disabled={saving}
            pendingAnnouncement=""
            className="h-auto min-h-[44px] xl:min-h-[36px] px-5"
          >
            {saving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : saved ? (
              <Check className="w-4 h-4" />
            ) : null}
            {saved ? t('common.saved') : t('settings.savePreferences')}
          </Button>
        </div>
      </div>
    </div>
  )
}
