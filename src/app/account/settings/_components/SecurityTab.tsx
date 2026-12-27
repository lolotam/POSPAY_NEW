'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Shield, Eye, EyeOff, Loader2 } from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Label } from '@ui-sdk/react/label'
import { toast } from '@/components/ui/toast'

export function SecurityTab() {
  const t = useTranslations('account')
  const [passwords, setPasswords] = useState({ current: '', new: '', confirm: '' })
  const [showPasswords, setShowPasswords] = useState({ current: false, new: false, confirm: false })
  const [passwordError, setPasswordError] = useState('')
  const [saving, setSaving] = useState(false)

  const handleChangePassword = async () => {
    setPasswordError('')

    if (passwords.new !== passwords.confirm) {
      setPasswordError(t('settings.security.passwordsDoNotMatch'))
      return
    }

    if (passwords.new.length < 8) {
      setPasswordError(t('common.passwordMinLength'))
      return
    }

    setSaving(true)
    try {
      const res = await fetch('/api/account/password', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword: passwords.current,
          newPassword: passwords.new,
        }),
      })

      if (res.ok) {
        setPasswords({ current: '', new: '', confirm: '' })
        toast.success(t('settings.security.updated'))
      } else {
        const data = await res.json()
        setPasswordError(data.error || t('common.failedToChangePassword'))
      }
    } catch {
      setPasswordError(t('common.failedToChangePassword'))
    } finally {
      setSaving(false)
    }
  }

  const passwordFields = [
    { key: 'current' as const, id: 'security-current', label: t('common.currentPassword') },
    { key: 'new' as const, id: 'security-new', label: t('common.newPassword'), hint: t('settings.security.minimumHint') },
    { key: 'confirm' as const, id: 'security-confirm', label: t('common.confirmNewPassword') },
  ]

  return (
    <div>
      <div className="account-card-header">
        <div className="flex items-center gap-3">
          <span className="account-icon-box bg-pp-warning-soft text-pp-warning">
            <Shield className="w-4 h-4" />
          </span>
          <div>
            <h2 className="text-pp-lg font-semibold text-pp-fg">{t('settings.security.title')}</h2>
            <p className="text-pp-xs text-pp-fg-muted">{t('settings.security.subtitle')}</p>
          </div>
        </div>
      </div>
      <div className="grid gap-5 p-6 sm:p-8 lg:grid-cols-2">
        {passwordError && (
          <div
            role="alert"
            className="lg:col-span-full rounded-pp-md border border-pp-danger/30 bg-pp-danger-soft p-4 text-pp-sm text-pp-danger"
          >
            {passwordError}
          </div>
        )}
        {passwordFields.map((field) => (
          <div key={field.key} className="min-w-0">
            <Label htmlFor={field.id} className="block text-pp-sm font-medium text-pp-fg mb-2">
              {field.label}
            </Label>
            <div className="relative" dir="ltr">
              <Input
                id={field.id}
                type={showPasswords[field.key] ? 'text' : 'password'}
                value={passwords[field.key]}
                onChange={(e) => setPasswords({ ...passwords, [field.key]: e.target.value })}
                autoComplete={field.key === 'current' ? 'current-password' : 'new-password'}
                className="account-input pe-12"
              />
              <Button
                type="button"
                data-variant="ghost"
                onClick={() => setShowPasswords({ ...showPasswords, [field.key]: !showPasswords[field.key] })}
                aria-label={showPasswords[field.key] ? t('common.hidePassword') : t('common.showPassword')}
                className="absolute end-1 top-1/2 -translate-y-1/2 h-auto w-auto min-h-[44px] min-w-[44px] xl:min-h-[32px] xl:min-w-[32px] p-0"
              >
                {showPasswords[field.key] ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
              </Button>
            </div>
            {field.hint && <p className="text-pp-xs text-pp-fg-muted mt-2">{field.hint}</p>}
          </div>
        ))}

        {/* The save row closes the form: one clear action at its end. */}
        <div className="lg:col-span-full flex justify-end border-t border-pp-border pt-4">
          <Button
            type="button"
            data-variant="primary"
            onClick={handleChangePassword}
            disabled={saving || !passwords.current || !passwords.new || !passwords.confirm}
            pendingAnnouncement=""
            className="h-auto min-h-[44px] xl:min-h-[36px] px-5"
          >
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            {t('common.updatePassword')}
          </Button>
        </div>
      </div>
    </div>
  )
}
