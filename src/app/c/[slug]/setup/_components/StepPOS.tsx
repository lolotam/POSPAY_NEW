'use client'

import { useEffect, useMemo } from 'react'
import { useTranslations } from 'next-intl'
import { CreditCard, Receipt, Target, Check, ChevronDown } from 'lucide-react'
import { defaultPaymentMethods } from '@/lib/setup/seed-data'
import type { SetupWizardData } from '@/lib/setup/create-seed-data'
import { useStepSuggestions } from './useStepSuggestions'
import { AISuggestionChip } from './AISuggestionChip'
import { Input } from '@ui-sdk/react/input'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Radio, RadioGroup, RadioIndicator } from '@ui-sdk/react/radio'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { setupStyles } from './setupUi'

interface StepPOSProps {
  data: SetupWizardData
  companySlug: string
  businessType: string
  country: string
  countryName: string
  currency: string
  aiEnabled?: boolean
  onChange: (updates: Partial<SetupWizardData>) => void
}

interface POSSuggestion {
  receiptFormat?: string
  receiptNote?: string
  paymentMethods?: string[]
  paymentNote?: string
}

const receiptFormats = [
  { value: '58mm', labelKey: 'pos.receiptFormat.thermal58' },
  { value: '80mm', labelKey: 'pos.receiptFormat.thermal80' },
  { value: 'A4', labelKey: 'pos.receiptFormat.fullPage' },
] as const

export function StepPOS({ data, companySlug, businessType, country, countryName, currency, aiEnabled, onChange }: StepPOSProps) {
  const t = useTranslations('onboarding')

  const { suggestions, loading, dismissed, dismiss } = useStepSuggestions<POSSuggestion>({
    step: 'pos',
    context: { businessType, country, countryName, currency },
    companySlug,
    enabled: aiEnabled,
  })

  // Auto-set warehouse/cost center when data is available but values are undefined
  // This fixes the bug where the dropdown shows a pre-selected value but the
  // underlying data stays undefined unless the user interacts with the dropdown
  useEffect(() => {
    const updates: Partial<SetupWizardData> = {}
    if (!data.posWarehouseName && data.warehouses?.length) {
      updates.posWarehouseName = data.warehouses.find(w => w.isDefault)?.name || data.warehouses[0]?.name
    }
    if (!data.posCostCenter && data.costCenters?.length) {
      updates.posCostCenter = data.defaultCostCenter || data.costCenters.filter(Boolean)[0]
    }
    if (Object.keys(updates).length > 0) onChange(updates)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.warehouses, data.costCenters])

  const togglePaymentMethod = (method: string) => {
    const current = data.paymentMethods
    if (current.includes(method)) {
      if (current.length > 1) {
        onChange({ paymentMethods: current.filter(m => m !== method) })
      }
    } else {
      onChange({ paymentMethods: [...current, method] })
    }
  }

  /**
   * The label of a payment method is a display label: the value that goes to
   * the server stays the value of the enumeration.
   */
  const paymentMethodLabel = (method: string): string => {
    if (method === 'cash') return t('pos.paymentMethods.cash')
    if (method === 'card') return t('pos.paymentMethods.card')
    if (method === 'bank_transfer') return t('pos.paymentMethods.bank_transfer')
    return defaultPaymentMethods.find(p => p.method === method)?.label || method
  }

  // Helper to get receipt format label
  const getFormatLabel = (value: string) => {
    const format = receiptFormats.find(f => f.value === value)
    return format ? t(format.labelKey) : value
  }

  // Check if payment methods match suggestions
  const paymentMethodsMatch = suggestions?.paymentMethods
    && data.paymentMethods.length === suggestions.paymentMethods.length
    && data.paymentMethods.every(m => suggestions.paymentMethods!.includes(m))

  const warehouseItems = useMemo(
    () =>
      (data.warehouses || []).map((warehouse) => ({
        value: warehouse.name,
        label: warehouse.isDefault
          ? `${warehouse.name} ${t('pos.defaultSuffix')}`
          : warehouse.name,
      })),
    [data.warehouses, t]
  )

  const costCenterItems = useMemo(
    () =>
      (data.costCenters || []).filter(Boolean).map((costCenter) => ({
        value: costCenter,
        label: costCenter === data.defaultCostCenter
          ? `${costCenter} ${t('pos.defaultSuffix')}`
          : costCenter,
      })),
    [data.costCenters, data.defaultCostCenter, t]
  )

  return (
    <div className="space-y-5">
      {/* Step Header */}
      <div>
        <h2 className="text-lg font-bold text-pp-fg tracking-tight">
          {t('pos.title')}
        </h2>
        <p className="text-sm text-pp-fg-muted mt-0.5">
          {t('pos.subtitle')}
        </p>
      </div>

      {/* Payment Methods Section */}
      <div className="rounded-xl border border-pp-border bg-pp-surface p-5">
        <div className="flex items-center gap-3 mb-4">
          <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-pp-success-soft">
            <CreditCard size={16} className="text-pp-success" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-pp-fg">{t('pos.paymentMethods.title')}</h3>
            <p className="text-[11px] text-pp-fg-muted">{t('pos.paymentMethods.subtitle')}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {defaultPaymentMethods.map((pm) => (
            <label
              key={pm.method}
              className={`min-h-[44px] xl:min-h-0 flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border cursor-pointer transition-all duration-200 text-sm ${
                data.paymentMethods.includes(pm.method)
                  ? 'border-pp-primary bg-pp-info-soft/80 text-pp-primary shadow-pp-sm'
                  : 'border-pp-border hover:border-pp-border-strong text-pp-fg-soft'
              }`}
            >
              <Checkbox
                checked={data.paymentMethods.includes(pm.method)}
                onCheckedChange={() => togglePaymentMethod(pm.method)}
                aria-label={paymentMethodLabel(pm.method)}
                className={setupStyles.checkbox}
              >
                <CheckboxIndicator>
                  <Check size={12} className="text-pp-primary-fg" aria-hidden="true" />
                </CheckboxIndicator>
              </Checkbox>
              <span className="font-medium">{paymentMethodLabel(pm.method)}</span>
            </label>
          ))}
        </div>
        {!dismissed.has('paymentMethods') && (
          <AISuggestionChip
            label={suggestions?.paymentMethods ? suggestions.paymentMethods.map(m => paymentMethodLabel(m)).join(', ') : ''}
            reason={suggestions?.paymentNote}
            loading={loading}
            onApply={() => {
              if (suggestions?.paymentMethods) {
                onChange({ paymentMethods: suggestions.paymentMethods })
              }
            }}
            onDismiss={() => dismiss('paymentMethods')}
            alreadyApplied={!!paymentMethodsMatch}
          />
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Receipt Format Section */}
        <div className="rounded-xl border border-pp-border bg-pp-surface p-5">
          <div className="flex items-center gap-3 mb-4">
            <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-pp-accent-soft">
              <Receipt size={16} className="text-pp-accent" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-pp-fg">{t('pos.receiptFormat.title')}</h3>
              <p className="text-[11px] text-pp-fg-muted">{t('pos.receiptFormat.subtitle')}</p>
            </div>
          </div>
          <RadioGroup
            value={data.receiptFormat}
            onValueChange={(value) => {
              if (value) onChange({ receiptFormat: value })
            }}
            className="flex flex-wrap gap-2"
          >
            {receiptFormats.map((fmt) => (
              <label
                key={fmt.value}
                className={`min-h-[44px] xl:min-h-0 flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border cursor-pointer transition-all duration-200 text-sm ${
                  data.receiptFormat === fmt.value
                    ? 'border-pp-primary bg-pp-info-soft/80 text-pp-primary shadow-pp-sm'
                    : 'border-pp-border hover:border-pp-border-strong text-pp-fg-soft'
                }`}
              >
                <Radio value={fmt.value} aria-label={t(fmt.labelKey)} className="text-pp-primary">
                  <RadioIndicator />
                </Radio>
                <span className="font-medium">{t(fmt.labelKey)}</span>
              </label>
            ))}
          </RadioGroup>
          {!dismissed.has('receiptFormat') && (
            <AISuggestionChip
              label={suggestions?.receiptFormat ? getFormatLabel(suggestions.receiptFormat) : ''}
              reason={suggestions?.receiptNote}
              loading={loading}
              onApply={() => {
                if (suggestions?.receiptFormat) {
                  onChange({ receiptFormat: suggestions.receiptFormat })
                }
              }}
              onDismiss={() => dismiss('receiptFormat')}
              alreadyApplied={suggestions?.receiptFormat === data.receiptFormat}
            />
          )}
        </div>

        {/* POS Profile Section */}
        <div className="rounded-xl border border-pp-border bg-pp-surface p-5">
          <div className="flex items-center gap-3 mb-4">
            <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-pp-warning-soft">
              <Target size={16} className="text-pp-warning" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-pp-fg">{t('pos.profile.title')}</h3>
              <p className="text-[11px] text-pp-fg-muted">{t('pos.profile.subtitle')}</p>
            </div>
          </div>
          <div className="space-y-3">
            <Field name="posProfileName" className={setupStyles.field}>
              <FieldLabel className={setupStyles.fieldLabel}>{t('pos.profile.name')}</FieldLabel>
              <Input
                value={data.posProfileName}
                onValueChange={(value) => onChange({ posProfileName: value })}
                placeholder={t('pos.profile.namePlaceholder')}
                className={setupStyles.input}
              />
            </Field>

            {warehouseItems.length > 0 && (
              <Field name="posWarehouseName" className={setupStyles.field}>
                <FieldLabel className={setupStyles.fieldLabel}>{t('pos.profile.warehouse')}</FieldLabel>
                <Select
                  items={warehouseItems}
                  value={data.posWarehouseName || warehouseItems[0]?.value || ''}
                  onValueChange={(value) => {
                    if (value) onChange({ posWarehouseName: value })
                  }}
                >
                  <SelectTrigger className={setupStyles.selectTrigger}>
                    <SelectValue placeholder={t('pos.profile.warehouse')} />
                    <ChevronDown size={15} className="shrink-0 text-pp-fg-muted" aria-hidden="true" />
                  </SelectTrigger>
                  <SelectContent className={setupStyles.selectContent}>
                    {warehouseItems.map((item) => (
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
            )}

            {costCenterItems.length > 0 && (
              <Field name="posCostCenter" className={setupStyles.field}>
                <FieldLabel className={setupStyles.fieldLabel}>{t('pos.profile.costCenter')}</FieldLabel>
                <Select
                  items={costCenterItems}
                  value={data.posCostCenter || data.defaultCostCenter || costCenterItems[0]?.value || ''}
                  onValueChange={(value) => {
                    if (value) onChange({ posCostCenter: value })
                  }}
                >
                  <SelectTrigger className={setupStyles.selectTrigger}>
                    <SelectValue placeholder={t('pos.profile.costCenter')} />
                    <ChevronDown size={15} className="shrink-0 text-pp-fg-muted" aria-hidden="true" />
                  </SelectTrigger>
                  <SelectContent className={setupStyles.selectContent}>
                    {costCenterItems.map((item) => (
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
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
