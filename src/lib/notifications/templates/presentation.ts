import { DEFAULT_LOCALE, type AppLocale } from '@/i18n/config'
import {
  createFormatting,
  resolveDateFormat,
  resolveTimeFormat,
  resolveTimeZone,
  type Formatting,
} from '@/i18n/formatting'
import { deliveryMessage } from '@/lib/i18n/delivery-messages'

export interface NotificationPresentation {
  locale?: AppLocale
  channel?: 'sms' | 'email'
  dateFormat?: string | null
  timeFormat?: string | null
  timeZone?: string | null
  branchTimeZone?: string | null
}

export function notificationFormatting(
  currency: string, now: Date, settings: NotificationPresentation = {},
): Formatting {
  const locale = settings.locale ?? DEFAULT_LOCALE
  return createFormatting({
    locale,
    channel: settings.channel ?? 'sms',
    dateFormat: resolveDateFormat(settings.dateFormat, locale),
    timeFormat: resolveTimeFormat(settings.timeFormat),
    timeZone: resolveTimeZone({ branchTimeZone: settings.branchTimeZone, tenantTimeZone: settings.timeZone }),
    currency,
    referenceTime: now,
  })
}

export function gregorianYear(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en', {
    calendar: 'gregory', numberingSystem: 'latn', year: 'numeric', timeZone,
  }).format(now)
}

export function currentVariables(format: Formatting) {
  const { referenceTime, timeZone } = format.context
  return {
    current_date: format.formatCivilDate(referenceTime),
    current_time: format.formatWallTime(referenceTime),
    current_year: gregorianYear(referenceTime, timeZone),
  }
}

export function appointmentVariables(format: Formatting, date: string, time: string) {
  const day = format.formatCivilDate(date)
  const clock = format.formatWallTime(time)
  return {
    appointment_date: day,
    appointment_time: clock,
    appointment_datetime: deliveryMessage(format.context.locale, 'template.appointmentDateTime', { date: day, time: clock }),
  }
}

export function notificationStatus(status: string, locale: AppLocale): string {
  return deliveryMessage(locale, `template.status.${status}`) || status
}
