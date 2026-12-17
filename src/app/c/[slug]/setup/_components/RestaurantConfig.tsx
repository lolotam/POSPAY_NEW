'use client'

import { restaurantCategories, defaultTableAreas } from '@/lib/setup/seed-data'
import { defaultCategoryKeys } from '@/lib/setup/display-labels'
import type { SetupWizardData } from '@/lib/setup/create-seed-data'
import { useState, useEffect, useRef } from 'react'
import { useTranslations } from 'next-intl'
import { Plus, X, Check } from 'lucide-react'
import { AISuggestionBanner, AISuggestionChip } from './AISuggestionChip'
import { Input } from '@ui-sdk/react/input'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Button } from '@ui-sdk/react/button'
import { setupButtonClass, setupStyles } from './setupUi'

type DefaultAreaKey = `categories.restaurant.defaultAreas.${'mainHall' | 'outdoor' | 'vip'}`
const defaultAreaKeys = new Map<string, DefaultAreaKey>([
  ['Main Hall', 'categories.restaurant.defaultAreas.mainHall'],
  ['Outdoor', 'categories.restaurant.defaultAreas.outdoor'],
  ['VIP', 'categories.restaurant.defaultAreas.vip'],
])

interface RestaurantConfigProps {
  data: SetupWizardData
  onChange: (updates: Partial<SetupWizardData>) => void
  currency?: string
  suggestions?: {
    suggestedCategories?: string[]
    numberOfTables?: number
    tableNote?: string
  } | null
  suggestionsLoading?: boolean
  dismissed?: Set<string>
  onDismiss?: (key: string) => void
}

export function RestaurantConfig({ data, onChange, suggestions, suggestionsLoading, dismissed, onDismiss }: RestaurantConfigProps) {
  const t = useTranslations('onboarding')
  // The default names are stored as they are; only the words on the screen are translated.
  const categoryLabel = (name: string): string => {
    const key = defaultCategoryKeys(name).find((candidate) => t.has(candidate as never))
    return key ? t(key as never) : name
  }
  const [customCategory, setCustomCategory] = useState('')
  const [newArea, setNewArea] = useState('')

  const toggleCategory = (name: string) => {
    const current = data.selectedCategories
    if (current.includes(name)) {
      onChange({ selectedCategories: current.filter(c => c !== name) })
    } else {
      onChange({ selectedCategories: [...current, name] })
    }
  }

  const addArea = () => {
    const trimmed = newArea.trim()
    if (trimmed && !(data.tableAreas || []).includes(trimmed)) {
      onChange({ tableAreas: [...(data.tableAreas || []), trimmed] })
      setNewArea('')
    }
  }

  const removeArea = (area: string) => {
    const areas = (data.tableAreas || []).filter(a => a !== area)
    if (areas.length > 0) {
      onChange({ tableAreas: areas })
    }
  }

  // Initialize with defaults if empty - using useEffect to avoid render-time state updates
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
      const defaults = restaurantCategories.filter(c => c.selected).map(c => c.name)
      onChange({
        selectedCategories: defaults,
        tableAreas: data.tableAreas?.length ? data.tableAreas : defaultTableAreas,
      })
    }
  }, [data.selectedCategories.length, data.tableAreas, onChange])

  return (
    <div className="space-y-6">
      {/* Tables configuration */}
      <div>
        <Field name="numberOfTables" className={setupStyles.field}>
          <FieldLabel className={setupStyles.fieldLabel}>{t('categories.restaurant.tables')}</FieldLabel>
          <Input
            type="number"
            min="1"
            max="200"
            value={String(data.numberOfTables || 10)}
            onValueChange={(value) => onChange({ numberOfTables: parseInt(value) || 1 })}
            className={`${setupStyles.input} w-full sm:w-32`}
          />
        </Field>
        {/* AI suggestion for table count */}
        {!dismissed?.has('tables') && (
          <AISuggestionChip
            label={suggestions?.numberOfTables ? t('categories.restaurant.tablesSuggestion', { count: suggestions.numberOfTables }) : ''}
            reason={suggestions?.tableNote}
            loading={suggestionsLoading}
            onApply={() => {
              if (suggestions?.numberOfTables) {
                onChange({ numberOfTables: suggestions.numberOfTables })
              }
            }}
            onDismiss={() => onDismiss?.('tables')}
            alreadyApplied={suggestions?.numberOfTables === data.numberOfTables}
          />
        )}
      </div>

      {/* Table areas */}
      <div>
        <label className="block text-sm font-medium text-pp-fg-soft mb-1.5">
          {t('categories.restaurant.areas')}
        </label>
        <div className="flex flex-wrap gap-2 mb-2">
          {(data.tableAreas || []).map((area) => {
            const key = defaultAreaKeys.get(area)
            const label = key ? t(key) : area
            return (
              <span
                key={area}
                className="inline-flex items-center gap-1.5 ps-3 pe-1 py-0.5 bg-pp-info-soft text-pp-primary rounded text-sm border border-pp-primary"
              >
                {label}
                {(data.tableAreas || []).length > 1 && (
                  <Button
                    type="button"
                    onClick={() => removeArea(area)}
                    aria-label={t('categories.restaurant.removeAreaAria', { name: label })}
                    className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center hover:text-pp-info"
                  >
                    <X size={14} />
                  </Button>
                )}
              </span>
            )
          })}
        </div>
        <div className="flex gap-2 max-w-xs">
          <Input
            value={newArea}
            onValueChange={(value) => setNewArea(value)}
            onKeyDown={(e) => e.key === 'Enter' && addArea()}
            placeholder={t('categories.restaurant.addAreaPlaceholder')}
            aria-label={t('categories.restaurant.addAreaPlaceholder')}
            className={`${setupStyles.input} flex-1`}
          />
          <Button
            type="button"
            data-variant="outline"
            pendingAnnouncement=""
            onClick={addArea}
            disabled={!newArea.trim()}
            aria-label={t('categories.restaurant.addAreaAria')}
            className={setupButtonClass('outline', 'icon', 'h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0')}
          >
            <Plus size={18} />
          </Button>
        </div>
        <p className="text-xs text-pp-fg-muted mt-1">
          {t('categories.restaurant.distributionHint')}
        </p>
      </div>

      {/* Menu categories */}
      <div>
        <label className="block text-sm font-medium text-pp-fg-soft mb-3">
          {t('categories.restaurant.menuTitle')}
        </label>

        {/* AI suggestion banner */}
        {!dismissed?.has('categories') && (
          <AISuggestionBanner
            items={suggestions?.suggestedCategories || []}
            loading={suggestionsLoading}
            itemLabel={t('categories.restaurant.itemLabel')}
            onApplyAll={() => {
              if (suggestions?.suggestedCategories) {
                onChange({ selectedCategories: suggestions.suggestedCategories })
              }
            }}
            onDismiss={() => onDismiss?.('categories')}
          />
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
          {restaurantCategories.map((cat) => (
            <label
              key={cat.name}
              className={`min-h-[44px] xl:min-h-0 flex items-center gap-2 px-3 py-2.5 rounded border cursor-pointer transition-colors ${
                data.selectedCategories.includes(cat.name)
                  ? 'border-pp-primary bg-pp-info-soft text-pp-primary'
                  : 'border-pp-border hover:border-pp-border-strong'
              }`}
            >
              <Checkbox
                checked={data.selectedCategories.includes(cat.name)}
                onCheckedChange={() => toggleCategory(cat.name)}
                aria-label={categoryLabel(cat.name)}
                className={setupStyles.checkbox}
              >
                <CheckboxIndicator>
                  <Check size={12} className="text-pp-primary-fg" aria-hidden="true" />
                </CheckboxIndicator>
              </Checkbox>
              <span className="text-sm">{categoryLabel(cat.name)}</span>
            </label>
          ))}
        </div>

        {/* Add custom category */}
        <div className="flex gap-2 max-w-sm mt-3">
          <Input
            value={customCategory}
            onValueChange={(value) => setCustomCategory(value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                const trimmed = customCategory.trim()
                if (trimmed && !data.selectedCategories.includes(trimmed)) {
                  onChange({ selectedCategories: [...data.selectedCategories, trimmed] })
                  setCustomCategory('')
                }
              }
            }}
            placeholder={t('categories.restaurant.addPlaceholder')}
            aria-label={t('categories.restaurant.addPlaceholder')}
            className={`${setupStyles.input} flex-1`}
          />
          <Button
            type="button"
            data-variant="outline"
            pendingAnnouncement=""
            onClick={() => {
              const trimmed = customCategory.trim()
              if (trimmed && !data.selectedCategories.includes(trimmed)) {
                onChange({ selectedCategories: [...data.selectedCategories, trimmed] })
                setCustomCategory('')
              }
            }}
            disabled={!customCategory.trim()}
            aria-label={t('categories.restaurant.addAria')}
            className={setupButtonClass('outline', 'icon', 'h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0')}
          >
            <Plus size={18} />
          </Button>
        </div>
      </div>
    </div>
  )
}
