'use client'

import { supermarketCategories } from '@/lib/setup/seed-data'
import { defaultCategoryKeys } from '@/lib/setup/display-labels'
import type { SetupWizardData } from '@/lib/setup/create-seed-data'
import { useState, useEffect, useRef } from 'react'
import { useTranslations } from 'next-intl'
import { Plus, X, Check } from 'lucide-react'
import { AISuggestionBanner } from './AISuggestionChip'
import { Input } from '@ui-sdk/react/input'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Button } from '@ui-sdk/react/button'
import { setupButtonClass, setupStyles } from './setupUi'

interface SupermarketConfigProps {
  data: SetupWizardData
  onChange: (updates: Partial<SetupWizardData>) => void
  suggestions?: { suggestedCategories?: string[] } | null
  suggestionsLoading?: boolean
  dismissed?: Set<string>
  onDismiss?: (key: string) => void
}

export function SupermarketConfig({ data, onChange, suggestions, suggestionsLoading, dismissed, onDismiss }: SupermarketConfigProps) {
  const t = useTranslations('onboarding')
  // The default names are stored as they are; only the words on the screen are translated.
  const categoryLabel = (name: string): string => {
    const key = defaultCategoryKeys(name).find((candidate) => t.has(candidate as never))
    return key ? t(key as never) : name
  }
  const [customCategory, setCustomCategory] = useState('')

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
      const defaults = supermarketCategories.filter(c => c.selected).map(c => c.name)
      onChange({ selectedCategories: defaults })
    }
  }, [data.selectedCategories.length, onChange])

  const allCategories = [
    ...supermarketCategories.map(c => c.name),
    ...data.selectedCategories.filter(c => !supermarketCategories.find(r => r.name === c)),
  ]

  return (
    <div className="space-y-4">
      <div>
        <label className="block text-sm font-medium text-pp-fg-soft mb-3">
          {t('categories.supermarket.title')}
        </label>
        <p className="text-xs text-pp-fg-muted mb-3">
          {t('categories.supermarket.subtitle')}
        </p>

        {/* AI suggestion banner */}
        {!dismissed?.has('categories') && (
          <AISuggestionBanner
            items={suggestions?.suggestedCategories || []}
            loading={suggestionsLoading}
            itemLabel={t('categories.supermarket.itemLabel')}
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
                aria-label={categoryLabel(name)}
                className={setupStyles.checkbox}
              >
                <CheckboxIndicator>
                  <Check size={12} className="text-pp-primary-fg" aria-hidden="true" />
                </CheckboxIndicator>
              </Checkbox>
              <span className="text-sm">{categoryLabel(name)}</span>
            </label>
          ))}
        </div>
      </div>

      <div className="flex gap-2 max-w-sm">
        <Input
          value={customCategory}
          onValueChange={(value) => setCustomCategory(value)}
          onKeyDown={(e) => e.key === 'Enter' && addCustom()}
          placeholder={t('categories.supermarket.addPlaceholder')}
          aria-label={t('categories.supermarket.addPlaceholder')}
          className={`${setupStyles.input} flex-1`}
        />
        <Button
          type="button"
          data-variant="outline"
          pendingAnnouncement=""
          onClick={addCustom}
          disabled={!customCategory.trim()}
          aria-label={t('categories.supermarket.addAria')}
          className={setupButtonClass('outline', 'icon', 'h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0')}
        >
          <Plus size={18} />
        </Button>
      </div>

      {data.selectedCategories.filter(c => !supermarketCategories.find(r => r.name === c)).length > 0 && (
        <div className="flex flex-wrap gap-2 mt-2">
          {data.selectedCategories
            .filter(c => !supermarketCategories.find(r => r.name === c))
            .map(name => (
              <span key={name} className="inline-flex items-center gap-1 ps-2.5 pe-1 py-0.5 bg-pp-info-soft text-pp-primary rounded-full text-xs">
                {name}
                <button
                  type="button"
                  onClick={() => toggleCategory(name)}
                  aria-label={t('categories.supermarket.removeAria', { name })}
                  className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center hover:text-pp-info"
                >
                  <X size={14} />
                </button>
              </span>
            ))}
        </div>
      )}
    </div>
  )
}
