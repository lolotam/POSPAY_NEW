'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { User, Loader2, Check } from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Label } from '@ui-sdk/react/label'
import { toast } from '@/components/ui/toast'

interface ProfileTabProps {
  profile: { fullName: string; email: string; phone: string }
  onProfileChange: (profile: { fullName: string; email: string; phone: string }) => void
}

export function ProfileTab({ profile, onProfileChange }: ProfileTabProps) {
  const t = useTranslations('account')
  const tUi = useTranslations('ui')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  const handleSave = async () => {
    setSaving(true)
    try {
      const res = await fetch('/api/account', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        // An empty phone is left out, never sent as null: this tab cannot tell an account
        // without a phone from a profile that failed to load, and must not wipe a stored
        // number. Clearing the number is done on the profile page.
        body: JSON.stringify({ fullName: profile.fullName, ...(profile.phone.trim() ? { phone: profile.phone } : {}) }),
      })

      if (res.ok) {
        setSaved(true)
        toast.success(t('settings.profile.updated'))
        setTimeout(() => setSaved(false), 2000)
      } else {
        const data = await res.json()
        toast.error(data.error || t('common.failedToSaveProfile'))
      }
    } catch {
      toast.error(t('common.failedToSaveProfile'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div>
      <div className="account-card-header">
        <div className="flex items-center gap-3">
          <span className="account-icon-box account-icon-box-accent">
            <User className="w-4 h-4" />
          </span>
          <div>
            <h2 className="text-pp-lg font-semibold text-pp-fg">{t('common.profileInformation')}</h2>
            <p className="text-pp-xs text-pp-fg-muted">{t('settings.profile.subtitle')}</p>
          </div>
        </div>
      </div>
      <div className="grid gap-5 p-6 sm:p-8 lg:grid-cols-2">
        <div className="min-w-0">
          <Label htmlFor="profile-full-name" className="block text-pp-sm font-medium text-pp-fg mb-1.5">
            {t('common.fullName')}
          </Label>
          <Input
            id="profile-full-name"
            type="text"
            value={profile.fullName}
            onChange={(e) => onProfileChange({ ...profile, fullName: e.target.value })}
            className="account-input h-auto"
          />
        </div>
        <div className="min-w-0">
          <Label htmlFor="profile-phone" className="block text-pp-sm font-medium text-pp-fg mb-1.5">
            {t('common.phoneNumber')}
          </Label>
          <Input
            id="profile-phone"
            type="tel"
            value={profile.phone}
            onChange={(e) => onProfileChange({ ...profile, phone: e.target.value })}
            placeholder="+1 234 567 8900"
            dir="ltr"
            className="account-input h-auto"
          />
        </div>
        <div className="min-w-0 lg:col-span-full">
          <Label htmlFor="profile-email" className="block text-pp-sm font-medium text-pp-fg mb-1.5">
            {t('common.emailAddress')}
          </Label>
          <Input
            id="profile-email"
            type="email"
            value={profile.email}
            disabled
            dir="ltr"
            className="account-input h-auto disabled:opacity-100"
          />
          <p className="text-pp-xs text-pp-fg-muted mt-1.5">{t('common.emailCannotBeChanged')}</p>
        </div>

        {/* The save row closes the form: one clear action at its end. */}
        <div className="lg:col-span-full flex justify-end border-t border-pp-border pt-4">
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
            {saved ? t('common.saved') : tUi('grid.saveChanges')}
          </Button>
        </div>
      </div>
    </div>
  )
}
