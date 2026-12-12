'use client'

import { useEffect, useState, useRef } from 'react'
import { useTranslations } from 'next-intl'
import type { AppMessages } from '@/i18n/messages'
import { CheckIcon, Plus, X } from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Input } from '@ui-sdk/react/input'
import { salonCategories } from '@/lib/setup/seed-data'
import type { SetupWizardData } from '@/lib/setup/create-seed-data'
import { setupButtonClass, setupStyles } from './setupUi'

interface SalonConfigProps {
  data: SetupWizardData
  onChange: (updates: Partial<SetupWizardData>) => void
}

/**
 * The service categories every new salon starts with. The seed always creates
 * them, so the setup shows them as fixed and lets the owner add more.
 */
const DEFAULT_CATEGORY_NAMES = salonCategories
  .filter((category) => category.selected)
  .map((category) => category.name)

type SalonCategoryLabelKey = keyof AppMessages['onboarding']['categories']['salon']['categories']

/** The label key of every default category, in the onboarding namespace. */
const DEFAULT_CATEGORY_LABEL_KEYS: Partial<Record<string, SalonCategoryLabelKey>> = {
  'Hair Services': 'hairServices',
  'Colour & Treatment': 'colourTreatment',
  'Styling & Blow-dry': 'stylingBlowDry',
  'Nail Care': 'nailCare',
  'Skin & Facial': 'skinFacial',
}

/** Two names are the same category when they read the same, whatever the case or spacing. */
function normaliseName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase()
}

function sameName(a: string, b: string): boolean {
  return normaliseName(a) === normaliseName(b)
}

export function SalonConfig({ data, onChange }: SalonConfigProps) {
  const t = useTranslations('onboarding')
  const [customCategory, setCustomCategory] = useState('')

  const selected = data.selectedCategories ?? []

  // The five default categories belong to every salon catalog, so the setup
  // starts with them selected, the same pattern as the retail step.
  // The defaults are offered once, when the step opens. A company may start with no category,
  // so unticking everything afterwards must stay empty (QA-007).
  const offeredDefaults = useRef(false)
  useEffect(() => {
    if (offeredDefaults.current) return
    offeredDefaults.current = true
    if (selected.length === 0) {
      onChange({ selectedCategories: [...DEFAULT_CATEGORY_NAMES] })
    }
  }, [selected.length, onChange])

  const extraCategories = selected.filter(
    (name) => !DEFAULT_CATEGORY_NAMES.some((defaultName) => sameName(defaultName, name))
  )

  const addCustom = () => {
    const trimmed = customCategory.trim().replace(/\s+/g, ' ')
    if (!trimmed) return
    const alreadyThere =
      DEFAULT_CATEGORY_NAMES.some((name) => sameName(name, trimmed)) ||
      selected.some((name) => sameName(name, trimmed))
    if (alreadyThere) return
    onChange({ selectedCategories: [...selected, trimmed] })
    setCustomCategory('')
  }

  const removeCustom = (name: string) => {
    onChange({ selectedCategories: selected.filter((other) => !sameName(other, name)) })
  }

  const defaultCategories = DEFAULT_CATEGORY_NAMES.map((name) => {
    const labelKey = DEFAULT_CATEGORY_LABEL_KEYS[name]
    return {
      name,
      label: labelKey ? t(`categories.salon.categories.${labelKey}`) : name,
    }
  })

  return (
    <div className="space-y-4">
      <fieldset className="border-0 p-0 m-0">
        <legend className="block text-sm font-medium text-pp-fg-soft mb-3">
          {t('categories.salon.title')}
        </legend>
        <p className="text-xs text-pp-fg-muted mb-3">{t('categories.salon.subtitle')}</p>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
          {defaultCategories.map((category) => (
            <label
              key={category.name}
              className="min-h-[44px] xl:min-h-0 flex items-center gap-2 px-3 py-2.5 rounded border border-pp-border bg-pp-surface-2 text-pp-fg-soft"
            >
              <Checkbox checked disabled className={setupStyles.checkbox}>
                <CheckboxIndicator>
                  <CheckIcon aria-hidden="true" className="size-[12px]" />
                </CheckboxIndicator>
              </Checkbox>
              <span className="text-sm">{category.label}</span>
            </label>
          ))}
        </div>
      </fieldset>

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
          aria-label={t('categories.salon.addPlaceholder')}
          placeholder={t('categories.salon.addPlaceholder')}
          className={`${setupStyles.input} flex-1`}
        />
        <Button
          type="button"
          data-variant="outline"
          onClick={addCustom}
          aria-label={t('categories.salon.addAria')}
          disabled={!customCategory.trim()}
          className={setupButtonClass('outline', 'icon', 'h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0')}
        >
          <Plus size={18} aria-hidden="true" />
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
              <Button
                type="button"
                data-variant="ghost"
                onClick={() => removeCustom(name)}
                aria-label={t('categories.salon.removeAria', { name })}
                className={setupButtonClass('ghost', 'icon', 'h-auto w-auto rounded-full min-h-[44px] min-w-[44px] xl:h-5 xl:w-5 xl:min-h-0 xl:min-w-0 xl:p-0')}
              >
                <X size={14} aria-hidden="true" />
              </Button>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
