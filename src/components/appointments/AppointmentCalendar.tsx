'use client'

import { useState, useMemo } from 'react'
import { ChevronLeft, ChevronRight, Clock, User } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useFormatting } from '@/hooks/useFormatting'

// Base appointment interface for calendar display
interface BaseAppointment {
  id: string
  scheduledDate: string
  scheduledTime: string
  durationMinutes: number
  status: 'scheduled' | 'confirmed' | 'arrived' | 'completed' | 'cancelled' | 'no_show'
  customer: { name: string } | null
  vehicle: { make: string; model: string; licensePlate: string | null } | null
  serviceType: { name: string } | null
}

// Generic props to accept any appointment type that extends the base
interface Props<T extends BaseAppointment> {
  appointments: T[]
  onSelectDate?: (date: string) => void
  onSelectAppointment?: (appointment: T) => void
  selectedDate?: string
}

const statusColors = {
  scheduled: 'bg-pp-info',
  confirmed: 'bg-pp-success',
  arrived: 'bg-pp-warning',
  completed: 'bg-pp-primary',
  cancelled: 'bg-pp-danger',
  no_show: 'bg-pp-fg-muted',
}
const statuses = Object.keys(statusColors) as Array<keyof typeof statusColors>

export function AppointmentCalendar<T extends BaseAppointment>({ appointments, onSelectDate, onSelectAppointment, selectedDate }: Props<T>) {
  const t = useTranslations('ui.appointmentCalendar')
  const formatting = useFormatting()
  const today = new Date((formatting.formatDayNumber(formatting.context.referenceTime) ?? 0) * 86_400_000)
  const [currentMonth, setCurrentMonth] = useState(() => {
    return new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1))
  })
  const [hoveredDate, setHoveredDate] = useState<string | null>(null)

  // Get appointments grouped by date
  const appointmentsByDate = useMemo(() => {
    return appointments.reduce((acc, apt) => {
      if (!acc[apt.scheduledDate]) {
        acc[apt.scheduledDate] = []
      }
      acc[apt.scheduledDate].push(apt)
      return acc
    }, {} as Record<string, T[]>)
  }, [appointments])

  // Generate calendar days
  const calendarDays = useMemo(() => {
    const year = currentMonth.getUTCFullYear()
    const month = currentMonth.getUTCMonth()

    // First day of the month
    const firstDay = new Date(Date.UTC(year, month, 1))
    // Last day of the month
    const lastDay = new Date(Date.UTC(year, month + 1, 0))

    // Start from Sunday of the week containing the first day
    const startDate = new Date(firstDay)
    startDate.setUTCDate(startDate.getUTCDate() - startDate.getUTCDay())

    // End on Saturday of the week containing the last day
    const endDate = new Date(lastDay)
    endDate.setUTCDate(endDate.getUTCDate() + (6 - endDate.getUTCDay()))

    const days: { date: Date; isCurrentMonth: boolean }[] = []
    const current = new Date(startDate)

    while (current <= endDate) {
      days.push({
        date: new Date(current),
        isCurrentMonth: current.getUTCMonth() === month
      })
      current.setUTCDate(current.getUTCDate() + 1)
    }

    return days
  }, [currentMonth])

  function formatDateKey(date: Date): string {
    return date.toISOString().split('T')[0]
  }

  function goToPreviousMonth() {
    setCurrentMonth(new Date(Date.UTC(currentMonth.getUTCFullYear(), currentMonth.getUTCMonth() - 1, 1)))
  }

  function goToNextMonth() {
    setCurrentMonth(new Date(Date.UTC(currentMonth.getUTCFullYear(), currentMonth.getUTCMonth() + 1, 1)))
  }

  function goToToday() {
    setCurrentMonth(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)))
  }

  const todayStr = formatDateKey(today)

  return (
    <div className="bg-pp-surface rounded border border-pp-border">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-pp-border">
        <div className="flex items-center gap-2">
          <button
            onClick={goToPreviousMonth}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-fg-soft hover:bg-pp-surface-2 rounded"
            aria-label={t('previousMonth')}
          >
            <ChevronLeft size={20} className="rtl:-scale-x-100" />
          </button>
          <button
            onClick={goToNextMonth}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-fg-soft hover:bg-pp-surface-2 rounded"
            aria-label={t('nextMonth')}
          >
            <ChevronRight size={20} className="rtl:-scale-x-100" />
          </button>
          <h2 className="text-lg font-semibold ms-2 text-pp-fg">
            {formatting.formatMonth(formatDateKey(currentMonth), { style: 'long', includeYear: true })}
          </h2>
        </div>
        <button
          onClick={goToToday}
          className="min-h-[44px] xl:min-h-0 px-3 py-1 text-sm border border-pp-border-strong bg-pp-surface text-pp-fg-soft rounded hover:bg-pp-surface-2"
        >
          {t('today')}
        </button>
      </div>

      {/* Days of week header */}
      <div className="grid grid-cols-7 border-b border-pp-border">
        {calendarDays.slice(0, 7).map(({ date }) => {
          const day = formatDateKey(date)
          return (
            <div key={day} className="py-2 text-center text-xs sm:text-sm font-medium text-pp-fg-muted">
              {formatting.formatWeekday(day)}
            </div>
          )
        })}
      </div>

      {/* Calendar grid */}
      <div className="grid grid-cols-7">
        {calendarDays.map((day) => {
          const dateKey = formatDateKey(day.date)
          const dayAppointments = appointmentsByDate[dateKey] || []
          const isToday = dateKey === todayStr
          const isSelected = dateKey === selectedDate
          const isHovered = dateKey === hoveredDate

          return (
            <div
              key={dateKey}
              className={`min-h-[80px] sm:min-h-[100px] min-w-0 border-b border-e border-pp-border p-1 cursor-pointer transition-colors ${
                isSelected ? 'bg-pp-accent-soft' : !day.isCurrentMonth || isHovered ? 'bg-pp-surface-2' : ''
              }`}
              onClick={() => onSelectDate?.(dateKey)}
              onMouseEnter={() => setHoveredDate(dateKey)}
              onMouseLeave={() => setHoveredDate(null)}
            >
              <div className={`text-sm font-medium mb-1 ${
                isToday
                  ? 'w-7 h-7 flex items-center justify-center bg-pp-accent text-pp-accent-fg rounded-full mx-auto'
                  : day.isCurrentMonth ? 'text-pp-fg' : 'text-pp-fg-muted'
              }`}>
                {formatting.formatCount(day.date.getUTCDate())}
              </div>
              <div className="space-y-1">
                {dayAppointments.slice(0, 3).map(apt => {
                  const time = formatting.formatWallTime(apt.scheduledTime)
                  return (
                    <div
                      key={apt.id}
                      onClick={(e) => {
                        e.stopPropagation()
                        onSelectAppointment?.(apt)
                      }}
                      className={`text-xs px-1 py-0.5 rounded truncate cursor-pointer hover:opacity-80 ${statusColors[apt.status]} text-pp-primary-fg`}
                      title={`${time} - ${apt.customer?.name || t('noCustomer')} - ${apt.serviceType?.name || t('noService')}`}
                    >
                      <bdi>{time}</bdi> {apt.customer?.name?.split(' ')[0] || ''}
                    </div>
                  )
                })}
                {dayAppointments.length > 3 && (
                  <div className="text-xs text-pp-fg-muted ps-1">
                    {t('more', { count: formatting.formatCount(dayAppointments.length - 3) })}
                  </div>
                )}
              </div>
            </div>
          )
        })}
      </div>

      {/* Legend */}
      <div className="p-3 border-t border-pp-border flex flex-wrap gap-3">
        {statuses.map((status) => (
          <div key={status} className="flex items-center gap-1 text-xs">
            <div className={`w-3 h-3 rounded ${statusColors[status]}`} />
            <span className="text-pp-fg-soft">{t(`status.${status}`)}</span>
          </div>
        ))}
      </div>

      {/* Selected date appointments detail */}
      {selectedDate && appointmentsByDate[selectedDate]?.length > 0 && (
        <div className="border-t border-pp-border p-4">
          <h3 className="font-medium text-pp-fg mb-3">
            {formatting.formatWeekday(selectedDate, { style: 'long' })}, {formatting.formatCivilDate(selectedDate, { style: 'long' })}
          </h3>
          <div className="space-y-2">
            {[...appointmentsByDate[selectedDate]]
              .sort((a, b) => a.scheduledTime.localeCompare(b.scheduledTime))
              .map(apt => (
                <div
                  key={apt.id}
                  onClick={() => onSelectAppointment?.(apt)}
                  className="flex flex-wrap sm:flex-nowrap items-center gap-3 p-2 rounded border border-pp-border hover:bg-pp-surface-2 cursor-pointer"
                >
                  <div className={`w-1 h-10 rounded ${statusColors[apt.status]}`} />
                  <div className="flex items-center gap-1 text-sm font-medium min-w-[60px]">
                    <Clock size={14} className="text-pp-fg-muted" />
                    <bdi>{formatting.formatWallTime(apt.scheduledTime)}</bdi>
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <User size={14} className="text-pp-fg-muted" />
                      <span className="font-medium text-pp-fg">{apt.customer?.name || t('noCustomer')}</span>
                    </div>
                    <div className="text-sm text-pp-fg-muted">
                      {apt.serviceType?.name || t('noService')}
                      {apt.vehicle && (
                        <>
                          {' • '}
                          {apt.vehicle.licensePlate && <><bdi dir="ltr">{apt.vehicle.licensePlate}</bdi>{' '}</>}
                          {apt.vehicle.make} {apt.vehicle.model}
                        </>
                      )}
                    </div>
                  </div>
                  <span className={`px-2 py-0.5 text-xs rounded-full ${statusColors[apt.status]} text-pp-primary-fg`}>
                    {t(`status.${apt.status}`)}
                  </span>
                </div>
              ))}
          </div>
        </div>
      )}
    </div>
  )
}
