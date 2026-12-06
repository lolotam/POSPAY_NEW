'use client'

import { useState } from 'react'
import { CheckIcon, Plus, X } from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Input } from '@ui-sdk/react/input'
import { salonCategories } from '@/lib/setup/seed-data'
import type { SetupWizardData } from '@/lib/setup/create-seed-data'

interface SalonConfigProps {
  data: SetupWizardData
  onChange: (updates: Partial<SetupWizardData>) => void
}

/**
 * The service categories every new salon starts with. They are always created
 * by the seed, so they are shown as fixed; the setup adds the extra ones.
 */
const DEFAULT_CATEGORY_NAMES = salonCategories
  .filter((category) => category.selected)
  .map((category) => category.name)

export function SalonConfig({ data, onChange }: SalonConfigProps) {
  const [customCategory, setCustomCategory] = useState('')

  const extraCategories = data.selectedCategories.filter(
    (name) => !DEFAULT_CATEGORY_NAMES.includes(name)
  )

  const addCustom = () => {
    const trimmed = customCategory.trim()
    if (trimmed && !data.selectedCategories.includes(trimmed)) {
      onChange({ selectedCategories: [...data.selectedCategories, trimmed] })
      setCustomCategory('')
    }
  }

  const removeCustom = (name: string) => {
    onChange({ selectedCategories: data.selectedCategories.filter((c) => c !== name) })
  }

  return (
    <div className="space-y-4">
      <div>
        <label className="block text-sm font-medium text-pp-fg-soft mb-3">
          Service Categories
        </label>
        <p className="text-xs text-pp-fg-muted mb-3">
          Every new salon starts with these service categories. Add more if you need them.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
          {DEFAULT_CATEGORY_NAMES.map((name) => (
            <label
              key={name}
              className="min-h-[44px] xl:min-h-0 flex items-center gap-2 px-3 py-2.5 rounded border border-pp-border bg-pp-surface-2 text-pp-fg-soft"
            >
              <Checkbox checked disabled>
                <CheckboxIndicator>
                  <CheckIcon aria-hidden="true" className="size-[12px]" />
                </CheckboxIndicator>
              </Checkbox>
              <span className="text-sm">{name}</span>
            </label>
          ))}
        </div>
      </div>

      {/* Add extra category */}
      <div className="flex gap-2 max-w-sm">
        <Input
          value={customCategory}
          onValueChange={(value) => setCustomCategory(value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              addCustom()
            }
          }}
          placeholder="Add custom category..."
          className="flex-1"
        />
        <Button
          type="button"
          data-variant="outline"
          onClick={addCustom}
          aria-label="Add category"
          disabled={!customCategory.trim()}
          className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0"
        >
          <Plus size={18} />
        </Button>
      </div>

      {/* Extra category tags */}
      {extraCategories.length > 0 && (
        <div className="flex flex-wrap gap-2 mt-2">
          {extraCategories.map((name) => (
            <span
              key={name}
              className="inline-flex items-center gap-1 ps-2.5 pe-1 py-0.5 bg-pp-info-soft text-pp-primary rounded-full text-xs"
            >
              {name}
              <button
                type="button"
                onClick={() => removeCustom(name)}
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
