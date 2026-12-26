'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import { useTranslations } from 'next-intl'
import { User, Lock, Bell, Palette, Monitor } from 'lucide-react'
import { Card } from '@/components/pospay/Card'
import { PageTabs } from '@/components/pospay/PageTabs'
import { PageSkeleton } from '@/components/ui/skeleton'
import { useUnsavedChangesWarning } from '@/hooks'
import { DEFAULT_CURRENCY_CODE } from '@/lib/money/currencies'
import { DEFAULT_LOCALE, toAppLocale } from '@/i18n/config'
import { ProfileTab } from './_components/ProfileTab'
import { SecurityTab } from './_components/SecurityTab'
import { SessionsTab } from './_components/SessionsTab'
import { NotificationsTab } from './_components/NotificationsTab'
import { PreferencesTab } from './_components/PreferencesTab'

const tabs = [
  { id: 'profile', icon: User },
  { id: 'security', icon: Lock },
  { id: 'sessions', icon: Monitor },
  { id: 'notifications', icon: Bell },
  { id: 'preferences', icon: Palette },
]

export default function SettingsPage() {
  const t = useTranslations('account')
  const [activeTab, setActiveTab] = useState('profile')
  const [loading, setLoading] = useState(true)

  const [profile, setProfile] = useState({
    fullName: '',
    email: '',
    phone: '',
  })

  const [preferences, setPreferences] = useState({
    language: DEFAULT_LOCALE as string,
    timezone: 'UTC',
    dateFormat: 'MM/DD/YYYY',
    currency: DEFAULT_CURRENCY_CODE,
  })

  const [notifications, setNotifications] = useState({
    email: true,
    billing: true,
    security: true,
    marketing: false,
  })

  // Track original values for unsaved changes detection
  const [originalProfile, setOriginalProfile] = useState({ fullName: '', email: '', phone: '' })
  const [originalPreferences, setOriginalPreferences] = useState<{ language: string; timezone: string; dateFormat: string; currency: string }>({ language: DEFAULT_LOCALE, timezone: 'UTC', dateFormat: 'MM/DD/YYYY', currency: DEFAULT_CURRENCY_CODE })
  const [originalNotifications, setOriginalNotifications] = useState({ email: true, billing: true, security: true, marketing: false })

  const hasUnsavedChanges = useMemo(() => {
    const profileChanged = profile.fullName !== originalProfile.fullName || profile.phone !== originalProfile.phone
    const prefsChanged = preferences.language !== originalPreferences.language || preferences.timezone !== originalPreferences.timezone || preferences.dateFormat !== originalPreferences.dateFormat || preferences.currency !== originalPreferences.currency
    const notifsChanged = notifications.email !== originalNotifications.email || notifications.billing !== originalNotifications.billing || notifications.security !== originalNotifications.security || notifications.marketing !== originalNotifications.marketing
    return profileChanged || prefsChanged || notifsChanged
  }, [profile, preferences, notifications, originalProfile, originalPreferences, originalNotifications])

  useUnsavedChangesWarning(hasUnsavedChanges)

  const fetchAccount = useCallback(async () => {
    try {
      const res = await fetch('/api/account')
      if (res.ok) {
        const data = await res.json()
        const p = {
          fullName: data.fullName || '',
          email: data.email || '',
          phone: data.phone || '',
        }
        setProfile(p)
        setOriginalProfile(p)
      }
    } catch (error) {
      console.error('Failed to fetch account:', error)
    }
  }, [])

  const fetchPreferences = useCallback(async () => {
    try {
      const res = await fetch('/api/account/preferences')
      if (res.ok) {
        const data = await res.json()
        const prefs = {
          // A language saved before only Arabic and English were offered falls back to the default.
          language: toAppLocale(data.language) ?? DEFAULT_LOCALE,
          timezone: data.timezone || 'UTC',
          dateFormat: data.dateFormat || 'MM/DD/YYYY',
          currency: data.currency || DEFAULT_CURRENCY_CODE,
        }
        const notifs = {
          email: data.notifications?.email ?? true,
          billing: data.notifications?.billing ?? true,
          security: data.notifications?.security ?? true,
          marketing: data.notifications?.marketing ?? false,
        }
        setPreferences(prefs)
        setNotifications(notifs)
        setOriginalPreferences(prefs)
        setOriginalNotifications(notifs)
      }
    } catch (error) {
      console.error('Failed to fetch preferences:', error)
    }
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    Promise.all([fetchAccount(), fetchPreferences()]).finally(() => {
      setLoading(false)
    })
  }, [fetchAccount, fetchPreferences])

  if (loading) {
    return (
      <div className="space-y-8">
        <div>
          <h1 className="text-pp-2xl font-semibold tracking-tight text-pp-fg">{t('settings.title')}</h1>
          <p className="text-pp-sm text-pp-fg-muted mt-1">{t('settings.subtitle')}</p>
        </div>
        <PageSkeleton layout="form" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-pp-2xl font-semibold tracking-tight text-pp-fg">{t('settings.title')}</h1>
        <p className="text-pp-sm text-pp-fg-muted mt-1">{t('settings.subtitle')}</p>
      </div>

      <PageTabs
        tabs={tabs.map((tab) => ({
          value: tab.id,
          label: t(`settings.tabs.${tab.id}` as Parameters<typeof t.has>[0]),
          icon: tab.icon,
        }))}
        ariaLabel={t('settings.tabsLabel')}
        value={activeTab}
        onValueChange={setActiveTab}
        className="mb-5 overflow-x-auto no-scrollbar"
        panels={{
          [activeTab]: (
            <Card className="p-0 overflow-hidden">
              {activeTab === 'profile' && <ProfileTab profile={profile} onProfileChange={setProfile} />}
              {activeTab === 'security' && <SecurityTab />}
              {activeTab === 'sessions' && <SessionsTab />}
              {activeTab === 'notifications' && (
                <NotificationsTab notifications={notifications} onNotificationsChange={setNotifications} />
              )}
              {activeTab === 'preferences' && (
                <PreferencesTab preferences={preferences} onPreferencesChange={setPreferences} />
              )}
            </Card>
          ),
        }}
      />
    </div>
  )
}
