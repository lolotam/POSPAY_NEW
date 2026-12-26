'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Palette, Sun, Moon, Monitor, Globe, Calendar, Loader2, Check } from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Label } from '@ui-sdk/react/label'
import { Radio, RadioGroup } from '@ui-sdk/react/radio'
import { useTheme } from '@/components/providers/ThemeProvider'
import { toast } from '@/components/ui/toast'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { CURRENCIES as SUPPORTED_CURRENCIES, getCurrencySymbol } from '@/lib/money/currencies'
import { isAppLocale } from '@/i18n/config'
import { readLocaleCookie, writeLocaleCookie } from '@/i18n/cookie'
import { withSavedTimezone } from './timezone-options'

/** The timezones of the field; the caption of each one is translated. */
const TIMEZONES = [
  { value: 'UTC', key: 'utc' },
  { value: 'America/New_York', key: 'easternTime' },
  { value: 'America/Chicago', key: 'centralTime' },
  { value: 'America/Denver', key: 'mountainTime' },
  { value: 'America/Los_Angeles', key: 'pacificTime' },
  { value: 'Europe/London', key: 'london' },
  { value: 'Europe/Paris', key: 'paris' },
  { value: 'Asia/Kuwait', key: 'kuwait' },
  { value: 'Asia/Riyadh', key: 'riyadh' },
  { value: 'Asia/Qatar', key: 'doha' },
  { value: 'Asia/Bahrain', key: 'manama' },
  { value: 'Asia/Muscat', key: 'muscat' },
  { value: 'Asia/Dubai', key: 'dubai' },
  { value: 'Asia/Kolkata', key: 'india' },
  { value: 'Asia/Singapore', key: 'singapore' },
  { value: 'Asia/Tokyo', key: 'tokyo' },
  { value: 'Australia/Sydney', key: 'sydney' },
]

// Arabic and English only (owner decision E1, 2026-12-05). Each name is
// written in its own language.
const LANGUAGES = [
  { value: 'ar', label: 'العربية' },
  { value: 'en', label: 'English' },
]

/** The formats of the date field; the caption of each one is translated. */
const DATE_FORMATS = [
  { value: 'MM/DD/YYYY', key: 'mmddyyyyUs' },
  { value: 'DD/MM/YYYY', key: 'ddmmyyyyUkEurope' },
  { value: 'YYYY-MM-DD', key: 'yyyymmddIso' },
  { value: 'DD-MM-YYYY', key: 'ddmmyyyy' },
  { value: 'DD.MM.YYYY', key: 'ddmmyyyyDot' },
]

interface PreferencesTabProps {
  preferences: { language: string; timezone: string; dateFormat: string; currency: string }
  onPreferencesChange: (p: { language: string; timezone: string; dateFormat: string; currency: string }) => void
}

export function PreferencesTab({ preferences, onPreferencesChange }: PreferencesTabProps) {
  const { theme, setTheme } = useTheme()
  const t = useTranslations('account')
  const tUi = useTranslations('ui')
  const moneyLocale = useMoneyLocale()
  const currencyOptions = SUPPORTED_CURRENCIES.map(({ code, nameEn }) => ({
    value: code,
    label: `${nameEn} (${getCurrencySymbol(code, moneyLocale)})`,
  }))
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const router = useRouter()

  const handleSave = async () => {
    setSaving(true)
    try {
      const res = await fetch('/api/account/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(preferences),
      })

      if (res.ok) {
        // The cookie is what each request reads, so a saved language applies now.
        if (isAppLocale(preferences.language) && readLocaleCookie() !== preferences.language) {
          writeLocaleCookie(preferences.language)
          router.refresh()
        }
        setSaved(true)
        toast.success(t('settings.preferences.saved'))
        setTimeout(() => setSaved(false), 2000)
      } else {
        const data = await res.json()
        toast.error(data.error || t('settings.preferences.saveFailed'))
      }
    } catch {
      toast.error(t('settings.preferences.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  const themeOptions = [
    { id: 'light', label: tUi('theme.light'), icon: Sun },
    { id: 'dark', label: tUi('theme.dark'), icon: Moon },
    { id: 'system', label: tUi('theme.system'), icon: Monitor },
  ] as const

  const timezoneOptions = withSavedTimezone(
    TIMEZONES.map((timezone) => ({
      value: timezone.value,
      label: t(`settings.preferences.timezones.${timezone.key}` as Parameters<typeof t.has>[0]),
    })),
    preferences.timezone,
  )

  const dateFormatOptions = DATE_FORMATS.map((format) => ({
    value: format.value,
    label: t(`settings.preferences.dateFormats.${format.key}` as Parameters<typeof t.has>[0]),
  }))

  const selectFields = [
    { label: t('settings.preferences.language'), icon: Globe, value: preferences.language, key: 'language', options: LANGUAGES },
    {
      label: t('settings.preferences.timezone'),
      value: preferences.timezone,
      key: 'timezone',
      options: timezoneOptions,
    },
    { label: t('settings.preferences.dateFormat'), icon: Calendar, value: preferences.dateFormat, key: 'dateFormat', options: dateFormatOptions },
    { label: t('settings.preferences.currency'), value: preferences.currency, key: 'currency', options: currencyOptions, hint: t('settings.preferences.currencyHint') },
  ]

  return (
    <div>
      <div className="account-card-header">
        <div className="flex items-center gap-3">
          <span className="account-icon-box account-icon-box-accent">
            <Palette className="w-4 h-4" />
          </span>
          <div>
            <h2 className="text-pp-lg font-semibold text-pp-fg">{t('settings.preferences.title')}</h2>
            <p className="text-pp-xs text-pp-fg-muted">{t('settings.preferences.subtitle')}</p>
          </div>
        </div>
      </div>
      <div className="p-6 space-y-6 max-w-lg">
        {/* Theme Selection */}
        <div>
          <Label className="block text-pp-sm font-medium text-pp-fg mb-2.5">
            {t('settings.preferences.theme')}
          </Label>
          <RadioGroup
            aria-label={t('settings.preferences.theme')}
            value={theme}
            onValueChange={(next) => {
              if (next === 'light' || next === 'dark' || next === 'system') setTheme(next)
            }}
            className="grid grid-cols-3 gap-3"
          >
            {themeOptions.map((opt) => (
              <Radio
                key={opt.id}
                value={opt.id}
                render={(props, state) => (
                  <button
                    {...props}
                    type="button"
                    className={`w-full h-auto min-h-[44px] flex flex-col items-center justify-center gap-2 border p-3.5 rounded-pp-md transition-colors ${
                      state.checked
                        ? 'border-pp-accent bg-pp-accent-soft text-pp-accent-soft-fg hover:bg-pp-accent-soft'
                        : 'border-pp-border bg-pp-surface text-pp-fg-soft hover:bg-pp-surface-2 hover:border-pp-border-strong'
                    }`}
                  >
                    <opt.icon aria-hidden="true" className={`w-5 h-5 ${state.checked ? '' : 'text-pp-fg-muted'}`} />
                    <span className="text-pp-sm font-medium">{opt.label}</span>
                  </button>
                )}
              />
            ))}
          </RadioGroup>
        </div>

        {selectFields.map((field) => (
          <div key={field.key}>
            <Label className="block text-pp-sm font-medium text-pp-fg mb-1.5">
              {field.icon ? (
                <span className="flex items-center gap-2">
                  <field.icon className="w-4 h-4 text-pp-fg-muted" />
                  {field.label}
                </span>
              ) : (
                field.label
              )}
            </Label>
            <select
              value={field.value}
              onChange={(e) => onPreferencesChange({ ...preferences, [field.key]: e.target.value })}
              className="account-input"
            >
              {field.options.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
            {field.hint && (
              <p className="text-pp-xs text-pp-fg-muted mt-1.5">{field.hint}</p>
            )}
          </div>
        ))}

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
  )
}
