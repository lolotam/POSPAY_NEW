'use client'

import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { ChevronDown, Plus, Trash2 } from 'lucide-react'
import { button, touchTarget } from '@/components/attendance/presentation'
import {
  DELIVERY_WEEKDAYS,
  type DeliveryDayHours,
  type DeliveryWeekday,
  type WeeklyHours,
} from '@/lib/pos/delivery/types'

export type DeliveryDayMode = 'unset' | 'closed' | 'all_day' | 'periods'

export interface DeliveryPeriodDraft {
  open: string
  close: string
}

export interface DeliveryDayDraft {
  mode: DeliveryDayMode
  periods: DeliveryPeriodDraft[]
}

export type WeeklyHoursDraft = Record<DeliveryWeekday, DeliveryDayDraft>

export interface DeliveryExceptionDraft {
  key: string
  localDate: string
  day: DeliveryDayDraft
}

const DAY_LABEL_KEYS = {
  sunday: 'days.sunday',
  monday: 'days.monday',
  tuesday: 'days.tuesday',
  wednesday: 'days.wednesday',
  thursday: 'days.thursday',
  friday: 'days.friday',
  saturday: 'days.saturday',
} as const

const control =
  touchTarget +
  ' w-full min-w-0 rounded-lg border border-pp-border-strong bg-pp-surface px-3 py-2 text-sm text-pp-fg'

function emptyDay(mode: DeliveryDayMode): DeliveryDayDraft {
  return { mode, periods: [] }
}

export function emptyWeeklyHoursDraft(): WeeklyHoursDraft {
  return Object.fromEntries(
    DELIVERY_WEEKDAYS.map((day) => [day, emptyDay('unset')]),
  ) as WeeklyHoursDraft
}

export function dayHoursToDraft(hours: DeliveryDayHours): DeliveryDayDraft {
  if (hours.mode === 'periods') {
    return {
      mode: 'periods',
      periods: hours.periods.map((period) => ({ open: period.open, close: period.close })),
    }
  }
  return emptyDay(hours.mode)
}

export function weeklyHoursToDraft(hours: WeeklyHours | null): WeeklyHoursDraft {
  if (!hours) return emptyWeeklyHoursDraft()
  return Object.fromEntries(
    DELIVERY_WEEKDAYS.map((day) => [day, dayHoursToDraft(hours[day])]),
  ) as WeeklyHoursDraft
}

function draftDayToHours(day: DeliveryDayDraft): DeliveryDayHours {
  if (day.mode === 'all_day') return { mode: 'all_day' }
  if (day.mode === 'periods') {
    return {
      mode: 'periods',
      periods: day.periods.map((period) => ({ open: period.open, close: period.close })),
    }
  }
  return { mode: 'closed' }
}

export function buildWeeklyHours(days: WeeklyHoursDraft): WeeklyHours | null {
  if (DELIVERY_WEEKDAYS.some((day) => days[day].mode === 'unset')) return null
  return Object.fromEntries(
    DELIVERY_WEEKDAYS.map((day) => [day, draftDayToHours(days[day])]),
  ) as WeeklyHours
}

export function buildCalendarExceptions(
  exceptions: DeliveryExceptionDraft[],
): Array<{ localDate: string; hours: DeliveryDayHours }> {
  return exceptions.map((exception) => ({
    localDate: exception.localDate.trim(),
    hours: draftDayToHours(exception.day),
  }))
}

/** Local preparation cutoff of a closing time: 30 minutes before closing. */
export function prepCutoff(close: string): string | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(close)
  if (!match) return null
  const total = (Number(match[1]) * 60 + Number(match[2]) - 30 + 1440) % 1440
  const hours = String(Math.floor(total / 60)).padStart(2, '0')
  const minutes = String(total % 60).padStart(2, '0')
  return `${hours}:${minutes}`
}

function ModeSelect({
  label,
  value,
  includeUnset,
  disabled,
  onChange,
}: {
  label: string
  value: DeliveryDayMode
  includeUnset: boolean
  disabled: boolean
  onChange: (mode: DeliveryDayMode) => void
}) {
  const t = useTranslations('restaurant.deliverySettings')
  const options: Array<[DeliveryDayMode, string]> = [
    ...(includeUnset ? ([['unset', t('modeUnset')]] as Array<[DeliveryDayMode, string]>) : []),
    ['closed', t('modeClosed')],
    ['all_day', t('modeAllDay')],
    ['periods', t('modePeriods')],
  ]
  return (
    <Select
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (typeof next === 'string') onChange(next as DeliveryDayMode)
      }}
    >
      <SelectTrigger
        aria-label={label}
        disabled={disabled}
        className="flex min-h-[44px] min-w-[44px] max-w-full items-center justify-between gap-2 rounded-lg border border-pp-border-strong bg-pp-surface px-3 py-2 text-sm text-pp-fg"
      >
        <SelectValue placeholder={label} />
        <ChevronDown size={16} aria-hidden />
      </SelectTrigger>
      <SelectContent className="z-[100] max-h-[60dvh] overflow-y-auto rounded border border-pp-border bg-pp-surface text-pp-fg shadow-pp-md">
        {options.map(([option, text]) => (
          <SelectItem
            key={option}
            value={option}
            label={text}
            className="flex min-h-[44px] min-w-[44px] items-center px-3 py-2 text-sm hover:bg-pp-surface-2 data-highlighted:bg-pp-surface-2"
          >
            {text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function DayEditor({
  day,
  includeUnset,
  disabled,
  modeLabel,
  periodPrefix,
  onChange,
}: {
  day: DeliveryDayDraft
  includeUnset: boolean
  disabled: boolean
  modeLabel: string
  periodPrefix: string
  onChange: (day: DeliveryDayDraft) => void
}) {
  const t = useTranslations('restaurant.deliverySettings')

  function setMode(mode: DeliveryDayMode) {
    if (mode === 'periods') {
      onChange({
        mode,
        periods: day.periods.length > 0 ? day.periods : [{ open: '', close: '' }],
      })
      return
    }
    onChange({ mode, periods: day.periods })
  }

  function updatePeriod(index: number, patch: Partial<DeliveryPeriodDraft>) {
    onChange({
      ...day,
      periods: day.periods.map((period, i) => (i === index ? { ...period, ...patch } : period)),
    })
  }

  function addPeriod() {
    onChange({ ...day, periods: [...day.periods, { open: '', close: '' }] })
  }

  function removePeriod(index: number) {
    onChange({ ...day, periods: day.periods.filter((_, i) => i !== index) })
  }

  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <ModeSelect
          label={modeLabel}
          value={day.mode}
          includeUnset={includeUnset}
          disabled={disabled}
          onChange={setMode}
        />
      </div>
      {day.mode === 'periods' && (
        <div className="grid min-w-0 gap-2">
          {day.periods.map((period, index) => {
            const cutoff = prepCutoff(period.close)
            return (
              <div
                key={index}
                className="flex min-w-0 flex-wrap items-end gap-2 rounded-lg border border-pp-border p-2"
              >
                <label className="grid min-w-0 flex-1 gap-1 text-sm">
                  <span>{t('from')}</span>
                  <Input
                    className={control}
                    dir="ltr"
                    type="time"
                    value={period.open}
                    onValueChange={(value) => updatePeriod(index, { open: value })}
                    disabled={disabled}
                    aria-label={`${periodPrefix} ${t('from')} ${index + 1}`}
                  />
                </label>
                <label className="grid min-w-0 flex-1 gap-1 text-sm">
                  <span>{t('to')}</span>
                  <Input
                    className={control}
                    dir="ltr"
                    type="time"
                    value={period.close}
                    onValueChange={(value) => updatePeriod(index, { close: value })}
                    disabled={disabled}
                    aria-label={`${periodPrefix} ${t('to')} ${index + 1}`}
                  />
                </label>
                <Button
                  type="button"
                  className={button + ' px-3'}
                  disabled={disabled}
                  onClick={() => removePeriod(index)}
                  aria-label={`${periodPrefix} ${t('removePeriod')} ${index + 1}`}
                >
                  <Trash2 size={16} aria-hidden />
                </Button>
                {cutoff && (
                  <p className="w-full text-xs text-pp-fg-soft">
                    {t('cutoffPreview', { time: cutoff })}
                  </p>
                )}
              </div>
            )
          })}
          <div>
            <Button
              type="button"
              className={button + ' inline-flex items-center gap-2'}
              disabled={disabled}
              onClick={addPeriod}
              aria-label={`${periodPrefix} ${t('addPeriod')}`}
            >
              <Plus size={16} aria-hidden />
              {t('addPeriod')}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

interface DeliveryHoursEditorProps {
  days: WeeklyHoursDraft
  exceptions: DeliveryExceptionDraft[]
  disabled?: boolean
  onDaysChange: (days: WeeklyHoursDraft) => void
  onExceptionsChange: (exceptions: DeliveryExceptionDraft[]) => void
}

export function DeliveryHoursEditor({
  days,
  exceptions,
  disabled = false,
  onDaysChange,
  onExceptionsChange,
}: DeliveryHoursEditorProps) {
  const t = useTranslations('restaurant.deliverySettings')

  function updateDay(day: DeliveryWeekday, next: DeliveryDayDraft) {
    onDaysChange({ ...days, [day]: next })
  }

  function updateException(index: number, patch: Partial<DeliveryExceptionDraft>) {
    onExceptionsChange(
      exceptions.map((exception, i) => (i === index ? { ...exception, ...patch } : exception)),
    )
  }

  function addException() {
    onExceptionsChange([
      ...exceptions,
      { key: crypto.randomUUID(), localDate: '', day: emptyDay('closed') },
    ])
  }

  function removeException(index: number) {
    onExceptionsChange(exceptions.filter((_, i) => i !== index))
  }

  return (
    <section className="grid min-w-0 gap-4 rounded-xl border border-pp-border bg-pp-surface p-3">
      <header className="grid min-w-0 gap-1">
        <h2 className="text-lg font-semibold">{t('hoursTitle')}</h2>
        <p className="text-sm text-pp-fg-soft">{t('hoursHelp')}</p>
      </header>
      <div className="grid min-w-0 gap-3">
        {DELIVERY_WEEKDAYS.map((day) => {
          const dayLabel = t(DAY_LABEL_KEYS[day])
          return (
            <div
              key={day}
              role="group"
              aria-label={dayLabel}
              className="grid min-w-0 gap-2 rounded-lg border border-pp-border p-3 md:grid-cols-[minmax(0,10rem)_minmax(0,1fr)] md:items-start"
            >
              <h3 className="text-sm font-semibold">{dayLabel}</h3>
              <DayEditor
                day={days[day]}
                includeUnset
                disabled={disabled}
                modeLabel={`${t('dayMode')} ${dayLabel}`}
                periodPrefix={dayLabel}
                onChange={(next) => updateDay(day, next)}
              />
            </div>
          )
        })}
      </div>
      <div className="grid min-w-0 gap-3 border-t border-pp-border pt-3">
        <header className="grid min-w-0 gap-1">
          <h2 className="text-lg font-semibold">{t('exceptionsTitle')}</h2>
          <p className="text-sm text-pp-fg-soft">{t('exceptionsHelp')}</p>
        </header>
        {exceptions.length === 0 && <p className="text-sm text-pp-fg-soft">{t('noExceptions')}</p>}
        {exceptions.map((exception, index) => (
          <div
            key={exception.key}
            role="group"
            aria-label={t('exceptionGroup', { index: index + 1 })}
            className="grid min-w-0 gap-2 rounded-lg border border-pp-border p-3"
          >
            <label className="grid min-w-0 gap-1 text-sm sm:max-w-xs">
              <span>{t('localDate')}</span>
              <Input
                className={control}
                dir="ltr"
                type="date"
                value={exception.localDate}
                onValueChange={(value) => updateException(index, { localDate: value })}
                disabled={disabled}
                aria-label={`${t('localDate')} ${index + 1}`}
              />
            </label>
            <DayEditor
              day={exception.day}
              includeUnset={false}
              disabled={disabled}
              modeLabel={`${t('dayMode')} ${t('localDate')} ${index + 1}`}
              periodPrefix={`${t('localDate')} ${index + 1}`}
              onChange={(next) => updateException(index, { day: next })}
            />
            <div>
              <Button
                type="button"
                className={button + ' inline-flex items-center gap-2'}
                disabled={disabled}
                onClick={() => removeException(index)}
                aria-label={`${t('removeException')} ${index + 1}`}
              >
                <Trash2 size={16} aria-hidden />
                {t('removeException')}
              </Button>
            </div>
          </div>
        ))}
        <div>
          <Button
            type="button"
            className={button + ' inline-flex items-center gap-2'}
            disabled={disabled}
            onClick={addException}
          >
            <Plus size={16} aria-hidden />
            {t('addException')}
          </Button>
        </div>
      </div>
    </section>
  )
}
