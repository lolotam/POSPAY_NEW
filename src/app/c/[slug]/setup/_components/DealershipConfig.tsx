'use client'

import { dealershipCategories, autoServiceGroups } from '@/lib/setup/seed-data'
import { moneyInputStep } from '@/lib/money'
import type { SetupWizardData } from '@/lib/setup/create-seed-data'
import type { ServiceGroupSeed } from '@/lib/setup/seed-data'
import { useState, useEffect, useRef } from 'react'
import { useTranslations } from 'next-intl'
import { Plus, X, ChevronDown, ChevronUp, Wrench, Check } from 'lucide-react'
import { AISuggestionBanner, AISuggestionChip } from './AISuggestionChip'
import { Input } from '@ui-sdk/react/input'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Button } from '@ui-sdk/react/button'
import { setupButtonClass, setupStyles } from './setupUi'

interface DealershipConfigProps {
  data: SetupWizardData
  onChange: (updates: Partial<SetupWizardData>) => void
  currency?: string
  suggestions?: {
    suggestedCategories?: string[]
    defaultLaborRate?: number
    laborRateNote?: string
  } | null
  suggestionsLoading?: boolean
  dismissed?: Set<string>
  onDismiss?: (key: string) => void
}

export function DealershipConfig({ data, onChange, currency, suggestions, suggestionsLoading, dismissed, onDismiss }: DealershipConfigProps) {
  const t = useTranslations('onboarding')
  const [customCategory, setCustomCategory] = useState('')
  const [serviceEnabled, setServiceEnabled] = useState(false)
  const [expandedGroup, setExpandedGroup] = useState<string | null>(null)

  // Initialize with defaults if empty
  // The defaults are offered once. A company may start with no category, so unticking everything
  // afterwards must stay empty (QA-007).
  const offeredDefaults = useRef(false)
  useEffect(() => {
    // The company data remembers that the defaults were offered, so a category list the user
    // emptied is not filled again, also when the step is left and opened again.
    if (data.categoriesOffered) return
    const firstRun = !offeredDefaults.current
    offeredDefaults.current = true
    if (data.selectedCategories.length === 0) onChange({ categoriesOffered: true })
    if (!firstRun) return
    if (data.selectedCategories.length === 0) {
      const defaults = dealershipCategories.filter(c => c.selected).map(c => c.name)
      onChange({ selectedCategories: defaults })
    }
  }, [data.selectedCategories.length, onChange])

  // Sync service enabled state from data
  useEffect(() => {
    if (data.selectedServiceGroups && data.selectedServiceGroups.length > 0) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setServiceEnabled(true)
    }
  }, [data.selectedServiceGroups])

  const toggleCategory = (name: string) => {
    const current = data.selectedCategories
    if (current.includes(name)) {
      onChange({ selectedCategories: current.filter(c => c !== name) })
    } else {
      onChange({ selectedCategories: [...current, name] })
    }
  }

  const addCustom = () => {
    const trimmed = customCategory.trim()
    if (trimmed && !data.selectedCategories.includes(trimmed)) {
      onChange({ selectedCategories: [...data.selectedCategories, trimmed] })
      setCustomCategory('')
    }
  }

  const toggleServiceCenter = () => {
    if (serviceEnabled) {
      // Disable: clear service groups and labor rate
      setServiceEnabled(false)
      onChange({ selectedServiceGroups: [], defaultLaborRate: undefined })
    } else {
      // Enable: initialize with all service groups
      setServiceEnabled(true)
      onChange({ selectedServiceGroups: autoServiceGroups, defaultLaborRate: 50 })
    }
  }

  const toggleGroup = (group: ServiceGroupSeed) => {
    const current = data.selectedServiceGroups || []
    const exists = current.find(g => g.name === group.name)
    if (exists) {
      onChange({ selectedServiceGroups: current.filter(g => g.name !== group.name) })
    } else {
      onChange({ selectedServiceGroups: [...current, group] })
    }
  }

  const isGroupSelected = (name: string) => {
    return (data.selectedServiceGroups || []).some(g => g.name === name)
  }

  const allCategories = [
    ...dealershipCategories.map(c => c.name),
    ...data.selectedCategories.filter(c => !dealershipCategories.find(r => r.name === c)),
  ]

  return (
    <div className="space-y-6">
      {/* Vehicle & Parts Categories */}
      <div>
        <label className="block text-sm font-medium text-pp-fg-soft mb-3">
          {t('categories.dealership.categories')}
        </label>
        <p className="text-xs text-pp-fg-muted mb-3">
          {t('categories.dealership.subtitle')}
        </p>

        {!dismissed?.has('categories') && (
          <AISuggestionBanner
            items={suggestions?.suggestedCategories || []}
            loading={suggestionsLoading}
            itemLabel={t('categories.dealership.itemLabel')}
            onApplyAll={() => {
              if (suggestions?.suggestedCategories) {
                onChange({ selectedCategories: suggestions.suggestedCategories })
              }
            }}
            onDismiss={() => onDismiss?.('categories')}
          />
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
          {allCategories.map((name) => (
            <label
              key={name}
              className={`min-h-[44px] xl:min-h-0 flex items-center gap-2 px-3 py-2.5 rounded border cursor-pointer transition-colors ${
                data.selectedCategories.includes(name)
                  ? 'border-pp-primary bg-pp-info-soft text-pp-primary'
                  : 'border-pp-border hover:border-pp-border-strong'
              }`}
            >
              <Checkbox
                checked={data.selectedCategories.includes(name)}
                onCheckedChange={() => toggleCategory(name)}
                aria-label={name}
                className={setupStyles.checkbox}
              >
                <CheckboxIndicator>
                  <Check size={12} className="text-pp-primary-fg" aria-hidden="true" />
                </CheckboxIndicator>
              </Checkbox>
              <span className="text-sm">{name}</span>
            </label>
          ))}
        </div>

        <div className="flex gap-2 max-w-sm mt-3">
          <Input
            value={customCategory}
            onValueChange={(value) => setCustomCategory(value)}
            onKeyDown={(e) => e.key === 'Enter' && addCustom()}
            placeholder={t('categories.dealership.addPlaceholder')}
            aria-label={t('categories.dealership.addPlaceholder')}
            className={`${setupStyles.input} flex-1`}
          />
          <Button
            type="button"
            data-variant="outline"
            pendingAnnouncement=""
            onClick={addCustom}
            disabled={!customCategory.trim()}
            aria-label={t('categories.dealership.addAria')}
            className={setupButtonClass('outline', 'icon', 'h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0')}
          >
            <Plus size={18} />
          </Button>
        </div>

        {data.selectedCategories.filter(c => !dealershipCategories.find(r => r.name === c)).length > 0 && (
          <div className="flex flex-wrap gap-2 mt-2">
            {data.selectedCategories
              .filter(c => !dealershipCategories.find(r => r.name === c))
              .map(name => (
                <span key={name} className="inline-flex items-center gap-1 ps-2.5 pe-1 py-0.5 bg-pp-info-soft text-pp-primary rounded-full text-xs">
                  {name}
                  <button
                    type="button"
                    onClick={() => toggleCategory(name)}
                    aria-label={t('categories.dealership.removeAria', { name })}
                    className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center hover:text-pp-info"
                  >
                    <X size={14} />
                  </button>
                </span>
              ))}
          </div>
        )}
      </div>

      {/* Service Center Toggle */}
      <div className="border border-pp-border rounded-md overflow-hidden">
        <button
          type="button"
          onClick={toggleServiceCenter}
          aria-pressed={serviceEnabled}
          className={`w-full min-h-[44px] xl:min-h-0 flex items-center justify-between gap-3 px-4 py-3.5 transition-colors ${
            serviceEnabled
              ? 'bg-pp-success-soft'
              : 'bg-pp-surface hover:bg-pp-surface-2'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className={`w-8 h-8 rounded flex items-center justify-center shrink-0 ${
              serviceEnabled ? 'bg-pp-success-soft' : 'bg-pp-surface-2'
            }`}>
              <Wrench size={16} className={serviceEnabled ? 'text-pp-success' : 'text-pp-fg-muted'} />
            </div>
            <div className="text-start">
              <span className="text-sm font-medium text-pp-fg">{t('categories.dealership.enableServiceCenter')}</span>
              <p className="text-xs text-pp-fg-muted">
                {t('categories.dealership.serviceCenterHint')}
              </p>
            </div>
          </div>
          <div className={`w-10 h-6 rounded-full transition-colors relative shrink-0 ${
            serviceEnabled ? 'bg-pp-success' : 'bg-pp-surface-3'
          }`}>
            <div className={`absolute top-1 start-1 w-4 h-4 rounded-full bg-pp-surface transition-transform ${
              serviceEnabled ? 'translate-x-4 rtl:-translate-x-4' : 'translate-x-0'
            }`} />
          </div>
        </button>

        {serviceEnabled && (
          <div className="px-4 py-4 border-t border-pp-border space-y-4">
            {/* Service Groups */}
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-2">
                {t('categories.dealership.groups')}
              </label>
              <div className="space-y-2">
                {autoServiceGroups.map((group) => (
                  <div key={group.name} className="border border-pp-border rounded overflow-hidden">
                    <div
                      className={`min-h-[44px] xl:min-h-0 flex items-center justify-between px-3 py-2.5 cursor-pointer transition-colors ${
                        isGroupSelected(group.name)
                          ? 'bg-pp-info-soft'
                          : 'bg-pp-surface'
                      }`}
                      onClick={() => setExpandedGroup(expandedGroup === group.name ? null : group.name)}
                    >
                      <label className="flex items-center gap-3 min-h-[44px] xl:min-h-0 cursor-pointer" onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          checked={isGroupSelected(group.name)}
                          onCheckedChange={() => toggleGroup(group)}
                          aria-label={group.name}
                          className={setupStyles.checkbox}
                        >
                          <CheckboxIndicator>
                            <Check size={12} className="text-pp-primary-fg" aria-hidden="true" />
                          </CheckboxIndicator>
                        </Checkbox>
                        <div>
                          <span className="text-sm font-medium text-pp-fg">{group.name}</span>
                          <span className="text-xs text-pp-fg-muted ms-2">
                            {t('categories.dealership.services', { count: group.services.length })}
                          </span>
                        </div>
                      </label>
                      {expandedGroup === group.name ? <ChevronUp size={16} className="text-pp-fg-muted" /> : <ChevronDown size={16} className="text-pp-fg-muted" />}
                    </div>
                    {expandedGroup === group.name && (
                      <div className="px-3 py-2 bg-pp-surface-2 border-t border-pp-border">
                        <div className="grid grid-cols-2 gap-1">
                          {group.services.map((service) => (
                            <div key={service.name} className="text-xs text-pp-fg-soft py-0.5">
                              {service.name}
                              {service.defaultHours && (
                                <span className="text-pp-fg-muted ms-1">
                                  <bdi dir="ltr">({service.defaultHours}h)</bdi>
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Default Labor Rate */}
            <Field name="defaultLaborRate" className={setupStyles.field}>
              <FieldLabel className={setupStyles.fieldLabel}>{t('categories.dealership.laborRate')}</FieldLabel>
              <Input
                type="number"
                min="0"
                step={currency ? moneyInputStep(currency) : '0.01'}
                value={String(data.defaultLaborRate || 50)}
                onValueChange={(value) => onChange({ defaultLaborRate: parseFloat(value) || 0 })}
                className={`${setupStyles.input} w-full sm:w-40`}
              />
            </Field>
            {!dismissed?.has('laborRate') && (
              <AISuggestionChip
                label={suggestions?.defaultLaborRate ? `${suggestions.defaultLaborRate} ${currency || ''}/hr` : ''}
                reason={suggestions?.laborRateNote}
                loading={suggestionsLoading}
                onApply={() => {
                  if (suggestions?.defaultLaborRate) {
                    onChange({ defaultLaborRate: suggestions.defaultLaborRate })
                  }
                }}
                onDismiss={() => onDismiss?.('laborRate')}
                alreadyApplied={suggestions?.defaultLaborRate === data.defaultLaborRate}
              />
            )}
          </div>
        )}
      </div>
    </div>
  )
}
