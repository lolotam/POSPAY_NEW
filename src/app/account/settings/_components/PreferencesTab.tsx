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
import {
  ACCOUNT_DESIGN_IDS,
  isAccountDesignId,
  useAccountDesign,
  type AccountDesignId,
} from '@/app/account/AccountDesignProvider'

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

/**
 * The miniature of each design, painted with the colors and the shapes of the
 * reference itself. The preview is decorative; the name and the description
 * beside it carry the words.
 */
const DESIGN_PREVIEWS: Record<AccountDesignId, {
  bg: string
  surface: string
  ink: string
  accent: string
  hero: string
  radius: string
  shadow: string
  pill?: boolean
}> = {
  executive: {
    bg: '#f7f8fa',
    surface: '#ffffff',
    ink: '#182033',
    accent: '#d64020',
    hero: '#182033',
    radius: '8px',
    shadow: '0 1px 2px rgba(24, 32, 51, 0.06)',
  },
  obsidian: {
    bg: '#080c15',
    surface: '#101726',
    ink: '#f8fafc',
    accent: '#f59e0b',
    hero: 'linear-gradient(135deg, #172554 0%, #0f172a 55%, #1e1b4b 100%)',
    radius: '11px',
    shadow: '0 8px 24px rgba(0, 0, 0, 0.32)',
  },
  glass: {
    bg: '#eef2f9',
    surface: 'rgba(255, 255, 255, 0.74)',
    ink: '#1e1b4b',
    accent: '#6366f1',
    hero: 'linear-gradient(135deg, #4f46e5, #7c3aed)',
    radius: '16px',
    shadow: '0 10px 30px rgba(79, 70, 229, 0.08)',
    pill: true,
  },
  zest: {
    bg: '#fffbf2',
    surface: '#ffffff',
    ink: '#18181b',
    accent: '#ff5a5f',
    hero: '#1e1b4b',
    radius: '12px',
    shadow: '3px 3px 0 #18181b',
  },
  ledger: {
    bg: '#f1f3f5',
    surface: '#ffffff',
    ink: '#111827',
    accent: '#0f766e',
    hero: '#0f766e',
    radius: '4px',
    shadow: 'none',
  },
}

function DesignPreview({ design }: { design: AccountDesignId }) {
  const preview = DESIGN_PREVIEWS[design]
  return (
    <span
      aria-hidden="true"
      className="block h-[64px] w-full overflow-hidden rounded-pp-md p-1.5"
      style={{ backgroundColor: preview.bg, border: `1px solid ${preview.pill ? 'rgba(99, 102, 241, 0.2)' : 'rgba(127, 127, 127, 0.14)'}` }}
    >
      <span className="flex h-full w-full flex-col gap-1">
        {/* The mini top bar and the hero row. */}
        <span className="flex items-center gap-1">
          <span className="size-2 rounded-full" style={{ backgroundColor: preview.accent }} />
          <span className="h-1 w-6 rounded-full" style={{ backgroundColor: preview.ink, opacity: 0.35 }} />
          <span className="ms-auto h-1.5 w-4 rounded-full" style={{ backgroundColor: preview.accent, opacity: 0.7 }} />
        </span>
        <span
          className="flex items-center px-1.5"
          style={{
            height: 14,
            borderRadius: preview.pill ? 999 : preview.radius,
            background: preview.hero,
            color: '#ffffff',
          }}
        >
          <span className="h-1 w-8 rounded-full" style={{ backgroundColor: 'rgba(255,255,255,0.75)' }} />
        </span>
        {/* Two small cards and a button, in the shape of the design. */}
        <span className="flex min-h-0 flex-1 gap-1">
          <span
            className="flex-1 rounded-sm"
            style={{ backgroundColor: preview.surface, borderRadius: preview.radius, boxShadow: preview.shadow }}
          />
          <span
            className="flex-1 rounded-sm"
            style={{ backgroundColor: preview.surface, borderRadius: preview.radius, boxShadow: preview.shadow }}
          />
          <span
            className="flex w-3 items-center justify-center"
            style={{ backgroundColor: preview.accent, borderRadius: preview.pill ? 999 : preview.radius }}
          >
            <span className="h-1 w-1 rounded-full" style={{ backgroundColor: 'rgba(255,255,255,0.85)' }} />
          </span>
        </span>
      </span>
    </span>
  )
}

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

  // The design of the whole /account area. A render without the provider —
  // a standalone render, a test — reads the safe default here, and a pick
  // outside a provider changes nothing.
  const { design, setDesign } = useAccountDesign()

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
      <div className="grid gap-6 p-6 sm:p-8">
        {/* Dashboard design */}
        <div>
          <Label className="block text-pp-sm font-medium text-pp-fg mb-2.5">
            {t('settings.preferences.dashboardDesign.title')}
          </Label>
          <RadioGroup
            aria-label={t('settings.preferences.dashboardDesign.title')}
            value={design}
            onValueChange={(next) => {
              if (isAccountDesignId(next)) setDesign(next)
            }}
            className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5"
          >
            {ACCOUNT_DESIGN_IDS.map((id) => (
              <Radio
                key={id}
                value={id}
                render={(props, state) => (
                  <button
                    {...props}
                    type="button"
                    onClick={(event) => {
                      props.onClick?.(event)
                      // Clicking the already-checked design still persists the
                      // choice: the radio behaviour skips a same-value change,
                      // so the default executive would otherwise never reach
                      // the browser storage. The store makes the write
                      // idempotent, so a duplicate call costs nothing.
                      if (state.checked) setDesign(id)
                    }}
                    className={`relative flex w-full h-auto min-h-[44px] flex-col items-stretch gap-2 border p-3 rounded-pp-md text-start transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pp-ring ${
                      state.checked
                        ? 'border-pp-accent bg-pp-accent-soft text-pp-accent-soft-fg hover:bg-pp-accent-soft'
                        : 'border-pp-border bg-pp-surface text-pp-fg-soft hover:bg-pp-surface-2 hover:border-pp-border-strong'
                    }`}
                  >
                    {state.checked && (
                      <span
                        aria-hidden="true"
                        className="absolute end-2 top-2 flex size-[18px] items-center justify-center rounded-full bg-pp-accent text-pp-accent-fg"
                      >
                        <Check className="size-3" strokeWidth={3} />
                      </span>
                    )}
                    <DesignPreview design={id} />
                    <span className="text-pp-sm font-semibold text-pp-fg">
                      {t(`settings.preferences.dashboardDesign.options.${id}.name` as Parameters<typeof t.has>[0])}
                    </span>
                    <span className="text-pp-2xs text-pp-fg-muted">
                      {t(`settings.preferences.dashboardDesign.options.${id}.description` as Parameters<typeof t.has>[0])}
                    </span>
                  </button>
                )}
              />
            ))}
          </RadioGroup>
          <p className="text-pp-xs text-pp-fg-muted mt-2">
            {t('settings.preferences.dashboardDesign.browserNote')}
          </p>
        </div>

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

        <div className="grid gap-5 lg:grid-cols-2">
          {selectFields.map((field) => (
            <div key={field.key} className="min-w-0">
              <Label htmlFor={`pref-${field.key}`} className="block text-pp-sm font-medium text-pp-fg mb-1.5">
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
                id={`pref-${field.key}`}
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
        </div>

        {/* The save row closes the form: one clear action at its end. The
            design of the dashboard is not part of this save: it applies at
            once and lives in the browser of the account. */}
        <div className="flex justify-end border-t border-pp-border pt-4">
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
