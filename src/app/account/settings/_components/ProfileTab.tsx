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
      <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center gap-3">
        <div className="w-10 h-10 bg-blue-100 dark:bg-blue-900/30 rounded-md flex items-center justify-center">
          <User className="w-5 h-5 text-blue-600 dark:text-blue-400" />
        </div>
        <div>
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{t('common.profileInformation')}</h2>
          <p className="text-sm text-gray-500 dark:text-gray-400">{t('settings.profile.subtitle')}</p>
        </div>
      </div>
      <div className="p-6 space-y-5 max-w-lg">
        <div>
          <Label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            {t('common.fullName')}
          </Label>
          <Input
            type="text"
            value={profile.fullName}
            onChange={(e) => onProfileChange({ ...profile, fullName: e.target.value })}
            className="w-full h-auto px-4 py-3 border border-gray-200 dark:border-gray-600 rounded-md focus:outline-none focus:ring-2 focus:ring-gray-900 dark:focus:ring-gray-500 bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
          />
        </div>
        <div>
          <Label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            {t('common.emailAddress')}
          </Label>
          <Input
            type="email"
            value={profile.email}
            disabled
            dir="ltr"
            className="w-full h-auto px-4 py-3 border border-gray-200 dark:border-gray-600 rounded-md bg-gray-50 dark:bg-gray-700 text-gray-500 cursor-not-allowed disabled:opacity-100"
          />
          <p className="text-xs text-gray-500 mt-2">{t('common.emailCannotBeChanged')}</p>
        </div>
        <div>
          <Label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            {t('common.phoneNumber')}
          </Label>
          <Input
            type="tel"
            value={profile.phone}
            onChange={(e) => onProfileChange({ ...profile, phone: e.target.value })}
            placeholder="+1 234 567 8900"
            dir="ltr"
            className="w-full h-auto px-4 py-3 border border-gray-200 dark:border-gray-600 rounded-md focus:outline-none focus:ring-2 focus:ring-gray-900 dark:focus:ring-gray-500 bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
          />
        </div>
        <Button
          onClick={handleSave}
          disabled={saving}
          pendingAnnouncement=""
          className="inline-flex h-auto items-center gap-2 border-0 px-6 py-3 bg-gray-900 dark:bg-gray-700 text-white rounded-md hover:bg-gray-800 dark:hover:bg-gray-600 disabled:opacity-50 font-medium transition-colors min-h-[44px] xl:min-h-0"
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
  )
}
