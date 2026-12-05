'use client'

import { useState } from 'react'
import { Layout, Tag, ShoppingCart, UtensilsCrossed, Car, Circle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LABEL_PRESETS, type LabelPreset } from '@/lib/labels/presets'
import { LabelPreview } from './LabelPreview'

interface TemplatePresetPickerProps {
  businessType?: string
  onSelect: (preset: LabelPreset) => void
  onSkip: () => void
}

const CATEGORY_ICONS: Record<string, React.ReactNode> = {
  retail: <Tag size={14} />,
  supermarket: <ShoppingCart size={14} />,
  restaurant: <UtensilsCrossed size={14} />,
  auto_service: <Car size={14} />,
  dealership: <Car size={14} />,
  special: <Circle size={14} />,
}

export function TemplatePresetPicker({ businessType, onSelect, onSkip }: TemplatePresetPickerProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null)

  // Filter presets by business type, show all if none specified
  const relevantPresets = businessType
    ? LABEL_PRESETS.filter(p => p.businessTypes.includes(businessType) || p.businessTypes.includes('all'))
    : LABEL_PRESETS

  const selectedPreset = relevantPresets.find(p => p.id === selectedId)

  // Group presets by their primary business type
  const grouped = relevantPresets.reduce<Record<string, LabelPreset[]>>((acc, p) => {
    const key = p.businessTypes[0] === 'all' ? 'universal' : p.businessTypes[0]
    if (!acc[key]) acc[key] = []
    acc[key].push(p)
    return acc
  }, {})

  const groupLabels: Record<string, string> = {
    universal: 'Universal',
    retail: 'Retail',
    supermarket: 'Supermarket',
    restaurant: 'Restaurant',
    auto_service: 'Auto Service',
    dealership: 'Dealership',
  }

  return (
    <div className="max-w-3xl mx-auto py-8 px-4 sm:px-0">
      <div className="text-center mb-6">
        <h2 className="text-xl font-semibold text-pp-fg">Start from a Preset</h2>
        <p className="text-sm text-pp-fg-muted mt-1">Choose a pre-configured label template or start blank</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 mb-6">
        {Object.entries(grouped).map(([group, presets]) => (
          <div key={group}>
            <div className="flex items-center gap-1.5 text-xs font-semibold text-pp-fg-muted uppercase mb-2 px-1">
              {CATEGORY_ICONS[group] || <Layout size={14} />}
              {groupLabels[group] || group}
            </div>
            {presets.map(preset => (
              <button
                type="button"
                key={preset.id}
                onClick={() => setSelectedId(preset.id === selectedId ? null : preset.id)}
                aria-pressed={selectedId === preset.id}
                className={`w-full min-h-[44px] xl:min-h-0 text-start p-3 rounded border mb-2 transition-colors ${
                  selectedId === preset.id
                    ? 'border-pp-primary bg-pp-surface-2 ring-1 ring-pp-primary'
                    : 'border-pp-border hover:border-pp-border-strong bg-pp-surface'
                }`}
              >
                <div className="font-medium text-sm text-pp-fg">{preset.name}</div>
                <div className="text-xs text-pp-fg-muted mt-0.5">{preset.description}</div>
              </button>
            ))}
          </div>
        ))}
      </div>

      {/* Preview of selected preset */}
      {selectedPreset && (
        <div className="border border-pp-border rounded-lg p-4 bg-pp-surface-2 mb-6 overflow-x-auto">
          <h4 className="text-sm font-medium text-pp-fg-soft mb-3">Preview: {selectedPreset.name}</h4>
          <div className="flex justify-center-safe">
            <LabelPreview
              template={{
                widthMm: selectedPreset.widthMm,
                heightMm: selectedPreset.heightMm,
                elements: selectedPreset.elements,
                labelShape: selectedPreset.labelShape,
                cornerRadius: selectedPreset.cornerRadius,
              }}
              maxWidth={350}
            />
          </div>
        </div>
      )}

      <div className="flex flex-wrap justify-center gap-3">
        <Button
          type="button"
          variant="outline"
          onClick={onSkip}
          className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-fg-soft bg-pp-surface border-pp-border hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3 rounded"
        >
          Start Blank
        </Button>
        <Button
          type="button"
          onClick={() => selectedPreset && onSelect(selectedPreset)}
          disabled={!selectedPreset}
          className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-primary-fg bg-pp-primary rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50 font-medium"
        >
          Use This Preset
        </Button>
      </div>
    </div>
  )
}
