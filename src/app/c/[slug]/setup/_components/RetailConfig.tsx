'use client'

import { retailCategories } from '@/lib/setup/seed-data'
import type { SetupWizardData } from '@/lib/setup/create-seed-data'
import { useState, useEffect } from 'react'
import { Plus, X } from 'lucide-react'
import { AISuggestionBanner } from './AISuggestionChip'
import { FormInput } from '@/components/ui/form-elements'
import { Button } from '@/components/ui/button'

interface RetailConfigProps {
  data: SetupWizardData
  onChange: (updates: Partial<SetupWizardData>) => void
  suggestions?: { suggestedCategories?: string[] } | null
  suggestionsLoading?: boolean
  dismissed?: Set<string>
  onDismiss?: (key: string) => void
}

export function RetailConfig({ data, onChange, suggestions, suggestionsLoading, dismissed, onDismiss }: RetailConfigProps) {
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
  useEffect(() => {
    if (data.selectedCategories.length === 0) {
      const defaults = retailCategories.filter(c => c.selected).map(c => c.name)
      onChange({ selectedCategories: defaults })
    }
  }, [data.selectedCategories.length, onChange])

  const allCategories = [
    ...retailCategories.map(c => c.name),
    ...data.selectedCategories.filter(c => !retailCategories.find(r => r.name === c)),
  ]

  return (
    <div className="space-y-4">
      <div>
        <label className="block text-sm font-medium text-pp-fg-soft mb-3">
          Product Categories
        </label>
        <p className="text-xs text-pp-fg-muted mb-3">
          Select the categories you want to start with. You can add more later.
        </p>

        {/* AI suggestion banner */}
        {!dismissed?.has('categories') && (
          <AISuggestionBanner
            items={suggestions?.suggestedCategories || []}
            loading={suggestionsLoading}
            itemLabel="categories"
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
              <input
                type="checkbox"
                checked={data.selectedCategories.includes(name)}
                onChange={() => toggleCategory(name)}
                className="rounded border-pp-border text-pp-primary focus:ring-pp-ring"
              />
              <span className="text-sm">{name}</span>
            </label>
          ))}
        </div>
      </div>

      {/* Add custom category */}
      <div className="flex gap-2 max-w-sm">
        <FormInput
          value={customCategory}
          onChange={(e) => setCustomCategory(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && addCustom()}
          placeholder="Add custom category..."
          className="flex-1"
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={addCustom}
          aria-label="Add category"
          disabled={!customCategory.trim()}
          className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0"
        >
          <Plus size={18} />
        </Button>
      </div>

      {/* Custom categories tags */}
      {data.selectedCategories.filter(c => !retailCategories.find(r => r.name === c)).length > 0 && (
        <div className="flex flex-wrap gap-2 mt-2">
          {data.selectedCategories
            .filter(c => !retailCategories.find(r => r.name === c))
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
  )
}
