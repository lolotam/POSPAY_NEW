'use client'

import { autoServiceGroups, autoServicePartCategories } from '@/lib/setup/seed-data'
import { moneyInputStep } from '@/lib/money'
import type { SetupWizardData } from '@/lib/setup/create-seed-data'
import type { ServiceGroupSeed } from '@/lib/setup/seed-data'
import { useState, useEffect } from 'react'
import { ChevronDown, ChevronUp, Plus, X } from 'lucide-react'
import { AISuggestionBanner, AISuggestionChip } from './AISuggestionChip'
import { FormInput, FormField } from '@/components/ui/form-elements'
import { Button } from '@/components/ui/button'

interface AutoServiceConfigProps {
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

export function AutoServiceConfig({ data, onChange, currency, suggestions, suggestionsLoading, dismissed, onDismiss }: AutoServiceConfigProps) {
  const [expandedGroup, setExpandedGroup] = useState<string | null>(null)
  const [customCategory, setCustomCategory] = useState('')

  // Initialize with defaults only if no data has been loaded (e.g. fresh setup)
  useEffect(() => {
    const hasServiceGroups = data.selectedServiceGroups && data.selectedServiceGroups.length > 0
    const hasCategories = data.selectedCategories && data.selectedCategories.length > 0
    if (!hasServiceGroups && !hasCategories) {
      const defaults = autoServicePartCategories.filter(c => c.selected).map(c => c.name)
      onChange({
        selectedServiceGroups: autoServiceGroups,
        selectedCategories: defaults,
      })
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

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

  const toggleCategory = (name: string) => {
    const current = data.selectedCategories
    if (current.includes(name)) {
      onChange({ selectedCategories: current.filter(c => c !== name) })
    } else {
      onChange({ selectedCategories: [...current, name] })
    }
  }

  // Don't render until service groups are initialized
  if (!data.selectedServiceGroups || data.selectedServiceGroups.length === 0) {
    return <div className="text-center py-8 text-pp-fg-muted">Loading service configuration...</div>
  }

  return (
    <div className="space-y-6">
      {/* Service Groups */}
      <div>
        <label className="block text-sm font-medium text-pp-fg-soft mb-3">
          Service Groups
        </label>
        <div className="space-y-2">
          {autoServiceGroups.map((group) => (
            <div key={group.name} className="border border-pp-border rounded overflow-hidden">
              <div
                className={`min-h-[44px] xl:min-h-0 flex items-center justify-between px-4 py-3 cursor-pointer transition-colors ${
                  isGroupSelected(group.name)
                    ? 'bg-pp-info-soft'
                    : 'bg-pp-surface'
                }`}
                onClick={() => setExpandedGroup(expandedGroup === group.name ? null : group.name)}
              >
                <label className="flex items-center gap-3 min-h-[44px] xl:min-h-0 cursor-pointer" onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    checked={isGroupSelected(group.name)}
                    onChange={() => toggleGroup(group)}
                    className="rounded border-pp-border text-pp-primary focus:ring-pp-ring"
                  />
                  <div>
                    <span className="text-sm font-medium text-pp-fg">{group.name}</span>
                    <span className="text-xs text-pp-fg-muted ms-2">
                      ({group.services.length} services)
                    </span>
                  </div>
                </label>
                {expandedGroup === group.name ? <ChevronUp size={18} className="text-pp-fg-muted" /> : <ChevronDown size={18} className="text-pp-fg-muted" />}
              </div>
              {expandedGroup === group.name && (
                <div className="px-4 py-2 bg-pp-surface-2 border-t border-pp-border">
                  <div className="grid grid-cols-2 gap-1">
                    {group.services.map((service) => (
                      <div key={service.name} className="text-xs text-pp-fg-soft py-1">
                        {service.name}
                        {service.defaultHours && (
                          <span className="text-pp-fg-muted ms-1">({service.defaultHours}h)</span>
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
      <div>
        <FormField label="Default Labor Rate (per hour)">
          <FormInput
            type="number"
            min="0"
            step={currency ? moneyInputStep(currency) : '0.01'}
            value={data.defaultLaborRate || 50}
            onChange={(e) => onChange({ defaultLaborRate: parseFloat(e.target.value) || 0 })}
            className="w-full sm:w-40"
          />
        </FormField>
        {/* AI suggestion for labor rate */}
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
        {!suggestions?.laborRateNote && (
          <p className="text-xs text-pp-fg-muted mt-1">
            Applied to all service types. Override individually later.
          </p>
        )}
      </div>

      {/* Parts Categories */}
      <div>
        <label className="block text-sm font-medium text-pp-fg-soft mb-3">
          Parts Categories
        </label>

        {/* AI suggestion banner */}
        {!dismissed?.has('categories') && (
          <AISuggestionBanner
            items={suggestions?.suggestedCategories || []}
            loading={suggestionsLoading}
            itemLabel="parts categories"
            onApplyAll={() => {
              if (suggestions?.suggestedCategories) {
                onChange({ selectedCategories: suggestions.suggestedCategories })
              }
            }}
            onDismiss={() => onDismiss?.('categories')}
          />
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
          {autoServicePartCategories.map((cat) => (
            <label
              key={cat.name}
              className={`min-h-[44px] xl:min-h-0 flex items-center gap-2 px-3 py-2.5 rounded border cursor-pointer transition-colors ${
                data.selectedCategories.includes(cat.name)
                  ? 'border-pp-primary bg-pp-info-soft text-pp-primary'
                  : 'border-pp-border hover:border-pp-border-strong'
              }`}
            >
              <input
                type="checkbox"
                checked={data.selectedCategories.includes(cat.name)}
                onChange={() => toggleCategory(cat.name)}
                className="rounded border-pp-border text-pp-primary focus:ring-pp-ring"
              />
              <span className="text-sm">{cat.name}</span>
            </label>
          ))}
        </div>

        <div className="flex gap-2 max-w-sm mt-3">
          <FormInput
            value={customCategory}
            onChange={(e) => setCustomCategory(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                const trimmed = customCategory.trim()
                if (trimmed && !data.selectedCategories.includes(trimmed)) {
                  onChange({ selectedCategories: [...data.selectedCategories, trimmed] })
                  setCustomCategory('')
                }
              }
            }}
            placeholder="Add custom category..."
            className="flex-1"
          />
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={() => {
              const trimmed = customCategory.trim()
              if (trimmed && !data.selectedCategories.includes(trimmed)) {
                onChange({ selectedCategories: [...data.selectedCategories, trimmed] })
                setCustomCategory('')
              }
            }}
            disabled={!customCategory.trim()}
            aria-label="Add custom category"
            className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0"
          >
            <Plus size={18} />
          </Button>
        </div>

        {data.selectedCategories.filter(c => !autoServicePartCategories.find(r => r.name === c)).length > 0 && (
          <div className="flex flex-wrap gap-2 mt-2">
            {data.selectedCategories
              .filter(c => !autoServicePartCategories.find(r => r.name === c))
              .map(name => (
                <span key={name} className="inline-flex items-center gap-1 ps-2.5 pe-1 py-0.5 bg-pp-info-soft text-pp-primary rounded-full text-xs">
                  {name}
                  <button
                    type="button"
                    onClick={() => toggleCategory(name)}
                    aria-label={`Remove ${name}`}
                    className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center hover:text-pp-info"
                  >
                    <X size={14} />
                  </button>
                </span>
              ))}
          </div>
        )}
      </div>
    </div>
  )
}
