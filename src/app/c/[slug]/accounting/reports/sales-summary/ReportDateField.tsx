'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { useFormatting } from '@/hooks/useFormatting'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import {
  CalendarDay, CalendarGrid, CalendarHeading, CalendarNext, CalendarPrevious,
  CalendarWeekday, CalendarWeekdays, CalendarWeeks,
  DatePicker, DatePickerContent, DatePickerTrigger,
} from '@ui-sdk/react/date-picker'
import { Input } from '@ui-sdk/react/input'
import { parseTenantDate } from '@/lib/utils/date-format'

export interface ReportDateFieldProps {
  id: string
  label: string
  value: string | null
  onChange: (value: string | null) => void
  /**
   * Tells the screen that the text of the field is not a day of the tenant,
   * so the report is not generated with a day that is not there.
   */
  onInvalid?: (invalid: boolean) => void
  today: string | undefined
  locale: string
  timeZone: string
}

/**
 * The date field of the report.
 *
 * The day is written and read in the pattern of the tenant (station 2.7), not
 * in the pattern of the language of the screen: the field shows the day the
 * way the company writes it, and it reads what the company writes. The
 * calendar of the field stays in the language of the screen, so the names of
 * the months and of the days are the ones the reader knows.
 */
export function ReportDateField({ id, label, value, onChange, onInvalid, today, locale, timeZone }: ReportDateFieldProps) {
  const t = useTranslations('reports.salesSummary.filters')
  const formatting = useFormatting()
  const pattern = formatting.context.dateFormat ?? 'DD/MM/YYYY'
  // The text the person typed, until it is read as a day or thrown away.
  // A field nobody typed in keeps its day: null means nobody touched it.
  const [typed, setTyped] = useState<string | null>(null)
  const [invalid, setInvalid] = useState(false)
  const [open, setOpen] = useState(false)

  /** The text of the field: what the person typed, or the day of the value. */
  const text = typed ?? (value ? formatting.formatCivilDate(value) : '')

  /** The state of the field, for the screen that reads the days. */
  function reportInvalid(next: boolean) {
    setInvalid(next)
    onInvalid?.(next)
  }

  /** The day the person wrote, read in the pattern of the tenant. */
  function commit() {
    // A field nobody typed in keeps the day it had: leaving it alone is not
    // emptying it.
    if (typed === null) return
    const written = typed.trim()
    if (written === '') {
      // The person emptied the field: the report reads no day.
      setTyped(null)
      reportInvalid(false)
      onChange(null)
      return
    }
    const day = parseTenantDate(written, pattern)
    if (!day) {
      // The text is not a day of the pattern of the tenant: it stays in the
      // field, the error is shown under it, and the report is not generated.
      reportInvalid(true)
      return
    }
    setTyped(null)
    reportInvalid(false)
    onChange(day)
  }

  return (
    <div className="flex-1 min-w-[150px]">
      <label htmlFor={id} className="block text-sm font-medium text-pp-fg-soft mb-1">{label}</label>
      <DatePicker
        locale={locale}
        today={today}
        timeZone={timeZone}
        value={value}
        open={open}
        onOpenChange={setOpen}
        onValueChange={(next) => {
          setTyped(null)
          reportInvalid(false)
          onChange(typeof next === 'string' ? next : null)
        }}
        required
      >
        <div data-slot="row" className="flex gap-1">
          <Input
            id={id}
            dir="ltr"
            value={text}
            required
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? `${id}-error` : undefined}
            onValueChange={(next) => {
              setTyped(next)
              // A text not read yet stops the report until it is read, so a
              // form sent while the field still has the focus never sends the
              // old day; the error itself waits for the person to leave the
              // field.
              setInvalid(false)
              onInvalid?.(true)
            }}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                // The day is read before the form would send the old value.
                event.preventDefault()
                commit()
                return
              }
              if (event.key === 'ArrowDown' && event.altKey) {
                // Alt+ArrowDown opens the calendar, the way the date field of
                // the product always did.
                event.preventDefault()
                setOpen(true)
              }
            }}
            className="min-w-0 flex-1 min-h-[44px] xl:min-h-0"
          />
          <DatePickerTrigger aria-label={t('openCalendar', { field: label })} className="inline-flex items-center justify-center size-[44px] xl:size-8">
            <CalendarDays size={16} aria-hidden="true" />
          </DatePickerTrigger>
        </div>
        <DatePickerContent aria-label={label} align="start" sideOffset={4} className="z-50 bg-pp-surface border border-pp-border rounded p-2">
          <div data-slot="row" className="flex items-center justify-between">
            <CalendarPrevious aria-label={t('previousMonth')} className="inline-flex items-center justify-center size-[44px] xl:size-8">
              <ChevronLeft size={16} className="rtl:rotate-180" aria-hidden="true" />
            </CalendarPrevious>
            <CalendarHeading />
            <CalendarNext aria-label={t('nextMonth')} className="inline-flex items-center justify-center size-[44px] xl:size-8">
              <ChevronRight size={16} className="rtl:rotate-180" aria-hidden="true" />
            </CalendarNext>
          </div>
          <CalendarGrid>
            <CalendarWeekdays>
              {(index) => <CalendarWeekday index={index} />}
            </CalendarWeekdays>
            <CalendarWeeks>
              {(cell) => <CalendarDay value={cell.date} className="size-[44px] xl:size-8" />}
            </CalendarWeeks>
          </CalendarGrid>
        </DatePickerContent>
      </DatePicker>
      {invalid && (
        <p id={`${id}-error`} role="alert" className="mt-1 text-xs text-pp-danger">
          {t('invalidDate', { format: pattern })}
        </p>
      )}
    </div>
  )
}
