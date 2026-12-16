'use client'

import { useEffect, useMemo, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Building2, DollarSign, BookOpen, Calendar, ChevronRight, ChevronDown, Folder, FolderOpen, FileText, Check } from 'lucide-react'
import type { SetupWizardData } from '@/lib/setup/create-seed-data'
import { setupLabelKey } from '@/lib/setup/display-labels'
import { getChartOfAccountsForBusinessType, type AccountTemplate } from '@/lib/accounting/default-coa'
import { useStepSuggestions } from './useStepSuggestions'
// AI suggestions are used for fiscal year pre-fill only (tax moved to settings)
import { LogoUpload } from '@/components/ui/logo-upload'
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { DEFAULT_CURRENCY_CODE, DEFAULT_TIMEZONE } from '@/lib/money/currencies'
import { setupStyles } from './setupUi'

interface StepBusinessProfileProps {
  data: SetupWizardData
  currency: string
  country: string
  countryName: string
  businessType: string
  companySlug: string
  aiEnabled?: boolean
  onChange: (updates: Partial<SetupWizardData>) => void
}

interface AISuggestion {
  fiscalYearStart?: string
  fiscalYearEnd?: string
  fiscalYearName?: string
}

function countAccounts(templates: AccountTemplate[]): number {
  let count = 0
  for (const t of templates) {
    if (!t.isGroup) count++
    if (t.children) count += countAccounts(t.children)
  }
  return count
}

function CoATreeNode({ account, numbered, depth = 0 }: { account: AccountTemplate; numbered: boolean; depth?: number }) {
  const t = useTranslations('onboarding')
  // The template names are the stored data; only the preview is translated.
  const coaKey = `coaNames.${setupLabelKey(account.name)}`
  const name = t.has(coaKey as never) ? t(coaKey as never) : account.name
  const [expanded, setExpanded] = useState(depth < 1)
  const hasChildren = account.isGroup && account.children && account.children.length > 0

  const label = numbered && account.accountNumber
    ? `${account.accountNumber} - ${name}`
    : name

  if (!hasChildren) {
    return (
      <div className="flex items-center gap-1.5 py-0.5" style={{ paddingInlineStart: `${depth * 16}px` }}>
        <FileText size={12} className="text-pp-fg-muted flex-shrink-0" />
        <span className="text-xs text-pp-fg-soft truncate">{label}</span>
      </div>
    )
  }

  return (
    <div>
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        className="flex items-center gap-1.5 py-0.5 min-h-[44px] xl:min-h-0 w-full text-start hover:bg-pp-surface-2 rounded transition-colors"
        style={{ paddingInlineStart: `${depth * 16}px` }}
      >
        {expanded
          ? <ChevronDown size={12} className="text-pp-fg-muted flex-shrink-0" />
          : <ChevronRight size={12} className="text-pp-fg-muted flex-shrink-0 rtl:-scale-x-100" />
        }
        {expanded
          ? <FolderOpen size={12} className="text-pp-primary flex-shrink-0" />
          : <Folder size={12} className="text-pp-primary flex-shrink-0" />
        }
        <span className="text-xs font-medium text-pp-fg truncate">{label}</span>
      </button>
      {expanded && account.children?.map((child) => (
        <CoATreeNode key={child.accountNumber} account={child} numbered={numbered} depth={depth + 1} />
      ))}
    </div>
  )
}

/**
 * The common time zones of the wizard.
 *
 * The value of a zone is its IANA name, and it never changes. The caption of
 * a zone is the offset and the name of the zone in the language of the
 * screen, so an Arabic setup never shows an English city.
 */
const COMMON_TIMEZONES = [
  { value: 'Pacific/Midway', offset: 'UTC-11:00', key: 'midway' },
  { value: 'Pacific/Honolulu', offset: 'UTC-10:00', key: 'honolulu' },
  { value: 'America/Anchorage', offset: 'UTC-09:00', key: 'anchorage' },
  { value: 'America/Los_Angeles', offset: 'UTC-08:00', key: 'pacificTime' },
  { value: 'America/Denver', offset: 'UTC-07:00', key: 'mountainTime' },
  { value: 'America/Chicago', offset: 'UTC-06:00', key: 'centralTime' },
  { value: 'America/New_York', offset: 'UTC-05:00', key: 'easternTime' },
  { value: 'America/Sao_Paulo', offset: 'UTC-03:00', key: 'brasilia' },
  { value: 'Atlantic/Azores', offset: 'UTC-01:00', key: 'azores' },
  { value: 'Europe/London', offset: 'UTC+00:00', key: 'london' },
  { value: 'Europe/Paris', offset: 'UTC+01:00', key: 'paris' },
  { value: 'Europe/Istanbul', offset: 'UTC+03:00', key: 'istanbul' },
  { value: 'Asia/Kuwait', offset: 'UTC+03:00', key: 'kuwait' },
  { value: 'Asia/Riyadh', offset: 'UTC+03:00', key: 'riyadh' },
  { value: 'Asia/Qatar', offset: 'UTC+03:00', key: 'doha' },
  { value: 'Asia/Bahrain', offset: 'UTC+03:00', key: 'manama' },
  { value: 'Asia/Dubai', offset: 'UTC+04:00', key: 'dubai' },
  { value: 'Asia/Muscat', offset: 'UTC+04:00', key: 'muscat' },
  { value: 'Asia/Karachi', offset: 'UTC+05:00', key: 'karachi' },
  { value: 'Asia/Kolkata', offset: 'UTC+05:30', key: 'india' },
  { value: 'Asia/Dhaka', offset: 'UTC+06:00', key: 'dhaka' },
  { value: 'Asia/Bangkok', offset: 'UTC+07:00', key: 'bangkok' },
  { value: 'Asia/Singapore', offset: 'UTC+08:00', key: 'singapore' },
  { value: 'Asia/Shanghai', offset: 'UTC+08:00', key: 'beijing' },
  { value: 'Asia/Tokyo', offset: 'UTC+09:00', key: 'tokyo' },
  { value: 'Australia/Sydney', offset: 'UTC+10:00', key: 'sydney' },
  { value: 'Pacific/Auckland', offset: 'UTC+12:00', key: 'auckland' },
] as const

function computeFiscalYearEnd(startDate: string): string {
  if (!startDate) return ''
  const start = new Date(startDate)
  if (isNaN(start.getTime())) return ''
  // End = start + 1 year - 1 day
  const end = new Date(start)
  end.setFullYear(end.getFullYear() + 1)
  end.setDate(end.getDate() - 1)
  return end.toISOString().split('T')[0]
}

function computeFiscalYearName(startDate: string, endDate: string): string {
  if (!startDate || !endDate) return ''
  const startYear = new Date(startDate).getFullYear()
  const endYear = new Date(endDate).getFullYear()
  if (isNaN(startYear) || isNaN(endYear)) return ''
  if (startYear === endYear) return `FY ${startYear}`
  return `FY ${startYear}-${endYear}`
}

export function StepBusinessProfile({
  data,
  currency,
  country,
  countryName,
  businessType,
  companySlug,
  aiEnabled,
  onChange,
}: StepBusinessProfileProps) {
  const t = useTranslations('onboarding')
  const coaTemplate = data.coaTemplate || 'numbered'
  const coaTree = useMemo(() => getChartOfAccountsForBusinessType(businessType), [businessType])
  const totalAccounts = useMemo(() => countAccounts(coaTree), [coaTree])

  const { suggestions } = useStepSuggestions<AISuggestion>({
    step: 'business_profile',
    context: { businessType, country, countryName, currency },
    companySlug,
    enabled: aiEnabled,
  })

  // Auto-detect timezone from browser if not already set
  useEffect(() => {
    if (!data.timezone) {
      try {
        const detected = Intl.DateTimeFormat().resolvedOptions().timeZone
        if (detected) {
          onChange({ timezone: detected })
        }
      } catch {
        // Fallback handled by server default
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Default fiscal year start to Jan 1 of current year if not set
  useEffect(() => {
    if (!data.fiscalYearStart) {
      const defaultStart = `${new Date().getFullYear()}-01-01`
      const defaultEnd = computeFiscalYearEnd(defaultStart)
      onChange({
        fiscalYearStart: defaultStart,
        fiscalYearEnd: defaultEnd,
        fiscalYearName: computeFiscalYearName(defaultStart, defaultEnd),
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Pre-fill fiscal year start from AI if not already changed by user
  useEffect(() => {
    if (!suggestions?.fiscalYearStart) return
    if (data.fiscalYearStart && data.fiscalYearStart !== `${new Date().getFullYear()}-01-01`) return // User already changed it
    const start = suggestions.fiscalYearStart
    const end = computeFiscalYearEnd(start)
    onChange({
      fiscalYearStart: start,
      fiscalYearEnd: end,
      fiscalYearName: computeFiscalYearName(start, end),
    })
  }, [suggestions, data.fiscalYearStart, onChange])

  // Auto-compute end date + name when start changes
  const fiscalYearEnd = useMemo(() => computeFiscalYearEnd(data.fiscalYearStart || ''), [data.fiscalYearStart])
  const fiscalYearName = useMemo(() => computeFiscalYearName(data.fiscalYearStart || '', fiscalYearEnd), [data.fiscalYearStart, fiscalYearEnd])

  // Keep end date and name in sync with wizard data
  useEffect(() => {
    if (!fiscalYearEnd || !fiscalYearName) return
    if (fiscalYearEnd !== data.fiscalYearEnd || fiscalYearName !== data.fiscalYearName) {
      onChange({ fiscalYearEnd, fiscalYearName })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fiscalYearEnd, fiscalYearName])

  const timezoneValue = data.timezone || DEFAULT_TIMEZONE
  const timezoneItems = useMemo(() => {
    const items: { value: string; label: string }[] = COMMON_TIMEZONES.map((tz) => ({
      value: tz.value,
      label: `(${tz.offset}) ${t(`businessProfile.timezones.${tz.key}`)}`,
    }))
    // The detected timezone is not always on the common list: a zone this
    // product does not know keeps its own IANA name.
    if (data.timezone && !items.some((item) => item.value === data.timezone)) {
      items.push({ value: data.timezone, label: data.timezone })
    }
    return items
  }, [data.timezone, t])

  const coaTemplateItems = [{ value: 'numbered', label: t('businessProfile.accounting.coaTemplateNumbered') }]

  return (
    <div className="space-y-5">
      {/* Step Header */}
      <div>
        <h2 className="text-lg font-bold text-pp-fg tracking-tight">
          {t('businessProfile.title')}
        </h2>
        <p className="text-sm text-pp-fg-muted mt-0.5">
          {t('businessProfile.subtitle')}
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Company Branding Section */}
        <div className="rounded-xl border border-pp-border bg-pp-surface p-5">
          <div className="flex items-center gap-3 mb-4">
            <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-pp-accent-soft">
              <Building2 size={16} className="text-pp-accent" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-pp-fg">{t('businessProfile.branding.title')}</h3>
              <p className="text-[11px] text-pp-fg-muted">{t('businessProfile.branding.subtitle')}</p>
            </div>
          </div>
          <LogoUpload
            currentLogoUrl={data.logoUrl}
            onLogoUploaded={(logoUrl) => onChange({ logoUrl })}
            onLogoRemoved={() => onChange({ logoUrl: undefined })}
            showRemoveButton={false}
            maxSizeMB={2}
            autoUpload
          />
        </div>

        {/* Fiscal Year Section */}
        <div className="rounded-xl border border-pp-border bg-pp-surface p-5">
          <div className="flex items-center gap-3 mb-4">
            <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-pp-warning-soft">
              <Calendar size={16} className="text-pp-warning" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-pp-fg">{t('businessProfile.fiscal.title')}</h3>
              <p className="text-[11px] text-pp-fg-muted">{t('businessProfile.fiscal.subtitle')}</p>
            </div>
          </div>
          <Field name="fiscalYearStart" className={setupStyles.field}>
            <FieldLabel className={setupStyles.fieldLabel}>{t('businessProfile.fiscal.startDate')}</FieldLabel>
            <div className="relative">
              <Calendar
                size={16}
                aria-hidden="true"
                className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-pp-fg-muted"
              />
              <Input
                type="date"
                value={data.fiscalYearStart || ''}
                onValueChange={(value) => onChange({ fiscalYearStart: value })}
                className={`${setupStyles.input} ps-9`}
                dir="ltr"
                required
              />
            </div>
          </Field>
          {data.fiscalYearStart && fiscalYearEnd && (
            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="px-3 py-2.5 bg-pp-surface-2 rounded-lg">
                <div className="text-[10px] uppercase tracking-wider text-pp-fg-muted font-medium">
                  {t('businessProfile.fiscal.period')}
                </div>
                <div className="text-sm font-semibold text-pp-fg mt-0.5">{fiscalYearName}</div>
              </div>
              <div className="px-3 py-2.5 bg-pp-surface-2 rounded-lg">
                <div className="text-[10px] uppercase tracking-wider text-pp-fg-muted font-medium">
                  {t('businessProfile.fiscal.ends')}
                </div>
                <div className="text-sm font-semibold text-pp-fg mt-0.5">
                  <bdi dir="ltr">
                    {new Date(fiscalYearEnd).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                  </bdi>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Accounting Settings Section */}
      <div className="rounded-xl border border-pp-border bg-pp-surface p-5">
        <div className="flex items-center gap-3 mb-4">
          <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-pp-info-soft">
            <DollarSign size={16} className="text-pp-primary" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-pp-fg">{t('businessProfile.accounting.title')}</h3>
            <p className="text-[11px] text-pp-fg-muted">{t('businessProfile.accounting.subtitle')}</p>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field name="currency" className={setupStyles.field}>
            <FieldLabel className={setupStyles.fieldLabel}>{t('businessProfile.accounting.currency')}</FieldLabel>
            <Input
              type="text"
              value={currency || DEFAULT_CURRENCY_CODE}
              disabled
              dir="ltr"
              className={setupStyles.input}
            />
            <FieldDescription className={setupStyles.fieldDescription}>
              {t('businessProfile.accounting.currencyHint')}
            </FieldDescription>
          </Field>
          <Field name="timezone" className={setupStyles.field}>
            <FieldLabel className={setupStyles.fieldLabel}>{t('businessProfile.accounting.timezone')}</FieldLabel>
            <Select
              items={timezoneItems}
              value={timezoneValue}
              onValueChange={(value) => {
                if (value) onChange({ timezone: value })
              }}
            >
              <SelectTrigger className={setupStyles.selectTrigger}>
                <SelectValue placeholder={t('businessProfile.accounting.timezone')} />
                <ChevronDown size={15} className="shrink-0 text-pp-fg-muted" aria-hidden="true" />
              </SelectTrigger>
              <SelectContent className={setupStyles.selectContent}>
                {timezoneItems.map((item) => (
                  <SelectItem
                    key={item.value}
                    value={item.value}
                    label={item.label}
                    className={setupStyles.selectItem}
                  >
                    <span className="flex-1 truncate">{item.label}</span>
                    <SelectItemIndicator className="text-pp-accent">
                      <Check size={14} aria-hidden="true" />
                    </SelectItemIndicator>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-4">
          <Field name="coaTemplate" className={setupStyles.field}>
            <FieldLabel className={setupStyles.fieldLabel}>{t('businessProfile.accounting.coaTemplate')}</FieldLabel>
            {/* The unnumbered template was removed: it wrote a NULL account
                number into a NOT NULL column, and the account numbers drive
                the mapping of the system accounts. */}
            <Select
              items={coaTemplateItems}
              value={coaTemplate}
              onValueChange={(value) => {
                if (value) onChange({ coaTemplate: value as 'numbered' })
              }}
            >
              <SelectTrigger className={setupStyles.selectTrigger}>
                <SelectValue placeholder={t('businessProfile.accounting.coaTemplate')} />
                <ChevronDown size={15} className="shrink-0 text-pp-fg-muted" aria-hidden="true" />
              </SelectTrigger>
              <SelectContent className={setupStyles.selectContent}>
                {coaTemplateItems.map((item) => (
                  <SelectItem
                    key={item.value}
                    value={item.value}
                    label={item.label}
                    className={setupStyles.selectItem}
                  >
                    <span className="flex-1 truncate">{item.label}</span>
                    <SelectItemIndicator className="text-pp-accent">
                      <Check size={14} aria-hidden="true" />
                    </SelectItemIndicator>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
      </div>

      {/* Chart of Accounts Preview */}
      <div className="rounded-xl border border-pp-border bg-pp-surface p-5">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-pp-success-soft">
              <BookOpen size={16} className="text-pp-success" />
            </div>
            <h3 className="text-sm font-semibold text-pp-fg">{t('businessProfile.coaPreview.title')}</h3>
          </div>
          <span className="text-xs text-pp-fg-muted font-medium bg-pp-surface-2 px-2 py-1 rounded-md">
            {t('businessProfile.coaPreview.accounts', { count: totalAccounts })}
          </span>
        </div>
        <div className="bg-pp-surface-2/80 rounded-lg border border-pp-border p-3 max-h-56 overflow-y-auto">
          {coaTree.map((root) => (
            <CoATreeNode key={root.accountNumber} account={root} numbered={coaTemplate === 'numbered'} />
          ))}
        </div>
      </div>
    </div>
  )
}
