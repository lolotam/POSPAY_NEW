'use client'

import { useTranslations } from 'next-intl'
import { Fuel } from 'lucide-react'

interface Props {
  value: number
  onChange?: (value: number) => void
  readonly?: boolean
}

type AutoServiceKey = Parameters<ReturnType<typeof useTranslations<'autoService'>>>[0]

const fuelLevels: { value: number; labelKey: AutoServiceKey }[] = [
  { value: 0, labelKey: 'inspection.fuelEmpty' },
  { value: 25, labelKey: 'inspection.fuelQuarter' },
  { value: 50, labelKey: 'inspection.fuelHalf' },
  { value: 75, labelKey: 'inspection.fuelThreeQuarters' },
  { value: 100, labelKey: 'inspection.fuelFull' },
]

export function FuelGauge({ value, onChange, readonly = false }: Props) {
  const t = useTranslations('autoService')
  const getColor = (level: number) => {
    if (level <= 25) return 'bg-pp-danger'
    if (level <= 50) return 'bg-pp-warning'
    return 'bg-pp-success'
  }

  const handleSliderChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    onChange?.(parseInt(e.target.value))
  }

  const handlePresetClick = (presetValue: number) => {
    if (!readonly) {
      onChange?.(presetValue)
    }
  }

  return (
    <div className="space-y-3">
      {/* Visual gauge */}
      <div className="relative bg-pp-surface-2 rounded-full h-8 overflow-hidden">
        <div
          className={`absolute start-0 top-0 h-full transition-all ${getColor(value)}`}
          style={{ width: `${value}%` }}
        />
        <div className="absolute inset-0 flex items-center justify-between px-3 text-xs font-medium">
          <span className={value < 15 ? 'text-pp-primary-fg' : 'text-pp-fg-soft'}>{t('inspection.fuelEmpty')}</span>
          <span className={value > 85 ? 'text-pp-primary-fg' : 'text-pp-fg-soft'}>{t('inspection.fuelFull')}</span>
        </div>
        <div className="absolute inset-0 flex items-center justify-center">
          <span className={`text-sm font-bold tabular-nums ${value > 40 && value < 60 ? 'text-pp-primary-fg' : 'text-pp-fg'}`}>
            {value}%
          </span>
        </div>
      </div>

      {/* Slider */}
      {!readonly && (
        <div className="px-1">
          <input
            type="range"
            min="0"
            max="100"
            step="5"
            value={value}
            onChange={handleSliderChange}
            className="w-full h-2 bg-pp-surface-3 rounded appearance-none cursor-pointer accent-pp-accent"
          />
        </div>
      )}

      {/* Preset buttons */}
      <div className="flex justify-between gap-2">
        {fuelLevels.map((level) => (
          <button
            key={level.value}
            type="button"
            onClick={() => handlePresetClick(level.value)}
            disabled={readonly}
            className={`min-h-[44px] xl:min-h-0 flex-1 py-2 text-sm font-medium rounded transition-colors ${
              value === level.value
                ? 'bg-pp-primary text-pp-primary-fg'
                : 'bg-pp-surface-2 text-pp-fg-soft hover:bg-pp-surface-3 disabled:hover:bg-pp-surface-2'
            } disabled:cursor-default`}
          >
            {t(level.labelKey)}
          </button>
        ))}
      </div>

      {/* Icon and value display */}
      <div className="flex items-center justify-center gap-2 text-pp-fg-soft">
        <Fuel size={20} className={value <= 25 ? 'text-pp-danger' : 'text-pp-fg-muted'} />
        <span className="text-sm">
          {t.rich('inspection.fuelLevelValue', {
            value: String(value),
            percentage: chunks => <span className="font-medium tabular-nums">{chunks}</span>,
          })}
        </span>
      </div>
    </div>
  )
}
