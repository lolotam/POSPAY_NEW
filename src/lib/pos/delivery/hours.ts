/**
 * Effective delivery calendars and the fixed preparation cutoff (spec FR-006
 * to FR-009; plan §6.3; T032).
 *
 * The evaluator is pure and deterministic: it expands the weekly calendar and
 * the dated replacements into real instants in the effective IANA time zone,
 * truncates incoming overnight service at dated replacements, merges adjoining
 * intervals, and evaluates a server-controlled instant against the merged
 * service. Ordinary acceptance is open during [open, close - 30 minutes); the
 * final 30 minutes of an interval return the preparation cutoff; outside every
 * interval the branch is closed. Intervals of 30 minutes or less have no
 * ordinary acceptance window, and continuous service has no artificial
 * midnight cutoff.
 */
import { isValidTimeZone } from '@/lib/branches/timezone'
import {
  DELIVERY_WEEKDAYS,
  type DeliveryDayHours,
  type DeliveryPeriod,
  type DeliveryWeekday,
  type WeeklyHours,
} from './types'

export const DELIVERY_PREP_CUTOFF_MINUTES = 30
export const DEFAULT_HOURS_LOOKAHEAD_DAYS = 370
const MAX_HOURS_LOOKAHEAD_DAYS = 3660
const MINUTE_MS = 60_000
const DAY_MS = 86_400_000
const PREP_CUTOFF_MS = DELIVERY_PREP_CUTOFF_MINUTES * MINUTE_MS

export type DeliveryHoursStatus = 'open' | 'cutoff' | 'closed' | 'unavailable'

export type DeliveryHoursRefusalCode =
  | 'DELIVERY_PREP_CUTOFF'
  | 'DELIVERY_BRANCH_CLOSED'
  | 'DELIVERY_AVAILABILITY_UNAVAILABLE'
  | null

export type DeliveryHoursUnavailableReason =
  | 'invalid_time_zone'
  | 'invalid_decision_instant'
  | 'missing_calendar'
  | 'invalid_calendar'
  | 'unresolved_local_boundary'

/** One effective continuous service interval resolved to real instants. */
export interface DeliveryHoursInterval {
  /** Local date (YYYY-MM-DD) on which the continuous service opened. */
  localDate: string
  openLocal: string
  /** Null when continuous service has no closing boundary within the horizon. */
  closeLocal: string | null
  cutoffLocal: string | null
  openAt: string
  closeAt: string | null
  cutoffAt: string | null
}

/** A future service window returned for refusal recovery. */
export interface DeliveryHoursWindow {
  localDate: string
  openLocal: string
  closeLocal: string | null
  cutoffLocal: string | null
  openAt: string
  closeAt: string | null
  cutoffAt: string | null
}

export interface DatedHoursReplacement {
  localDate: string
  hours: DeliveryDayHours
}

export interface EvaluateDeliveryHoursInput {
  weeklyHours: WeeklyHours | null
  exceptions?: readonly DatedHoursReplacement[]
  timeZone: string | null | undefined
  now: Date | string | number
  /** Forward horizon of the bounded search. Defaults to 370 local days. */
  maxLookaheadDays?: number
}

export interface DeliveryHoursEvaluation {
  status: DeliveryHoursStatus
  refusalCode: DeliveryHoursRefusalCode
  /** True only during an ordinary acceptance window. */
  acceptsOrdinaryDelivery: boolean
  timeZone: string | null
  evaluatedAt: string | null
  localDate: string | null
  localTime: string | null
  interval: DeliveryHoursInterval | null
  cutoffLocal: string | null
  closingLocal: string | null
  nextOpening: DeliveryHoursWindow | null
  reason: DeliveryHoursUnavailableReason | null
}

interface ZonedParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

const CIVIL_DAY = /^(\d{4})-(\d{2})-(\d{2})$/
const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/

function parseCivilDay(day: string): { y: number; m: number; d: number } | null {
  const match = CIVIL_DAY.exec(day)
  if (!match) return null
  const y = Number(match[1])
  const m = Number(match[2])
  const d = Number(match[3])
  const probe = new Date(Date.UTC(y, m - 1, d))
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) {
    return null
  }
  return { y, m, d }
}

function civilDayOfUtcMs(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

function addCivilDays(day: string, delta: number): string {
  const civil = parseCivilDay(day)
  if (!civil) throw new RangeError('Invalid civil day: ' + day)
  return civilDayOfUtcMs(Date.UTC(civil.y, civil.m - 1, civil.d + delta))
}

function weekdayIndex(day: string): number {
  const civil = parseCivilDay(day)
  if (!civil) throw new RangeError('Invalid civil day: ' + day)
  return new Date(Date.UTC(civil.y, civil.m - 1, civil.d)).getUTCDay()
}

function clockMinutes(value: string): number | null {
  const match = CLOCK.exec(value)
  if (!match) return null
  return Number(match[1]) * 60 + Number(match[2])
}

type ZonedPartsFormatter = Intl.DateTimeFormat

function createZonedPartsFormatter(timeZone: string): ZonedPartsFormatter {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

function zonedParts(instantMs: number, formatter: ZonedPartsFormatter): ZonedParts {
  const parts = formatter.formatToParts(new Date(instantMs))
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value)
  return {
    year: read('year'),
    month: read('month'),
    day: read('day'),
    hour: read('hour'),
    minute: read('minute'),
    second: read('second'),
  }
}

/** The offset of the zone at an instant in milliseconds (east is positive). */
function zoneOffsetMs(instantMs: number, formatter: ZonedPartsFormatter): number {
  const parts = zonedParts(instantMs, formatter)
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  )
  return asUtc - Math.floor(instantMs / 1000) * 1000
}

function localDateOf(instantMs: number, formatter: ZonedPartsFormatter): string {
  const parts = zonedParts(instantMs, formatter)
  return String(parts.year).padStart(4, '0') + '-' +
    String(parts.month).padStart(2, '0') + '-' +
    String(parts.day).padStart(2, '0')
}

function localClockOf(instantMs: number, formatter: ZonedPartsFormatter): string {
  const parts = zonedParts(instantMs, formatter)
  return String(parts.hour).padStart(2, '0') + ':' + String(parts.minute).padStart(2, '0')
}

function localTimeOf(instantMs: number, formatter: ZonedPartsFormatter): string {
  const parts = zonedParts(instantMs, formatter)
  return localClockOf(instantMs, formatter) + ':' + String(parts.second).padStart(2, '0')
}

/**
 * Resolve one local wall time (civil day + HH:MM in the zone) to an instant.
 *
 * A spring-forward gap has no instant and returns null; an ambiguous
 * fall-back wall time resolves to its earliest occurrence. An unresolved
 * boundary never establishes governed availability.
 */
function wallTimeToEpochMs(day: string, clock: string, formatter: ZonedPartsFormatter): number | null {
  const civil = parseCivilDay(day)
  const minutes = clockMinutes(clock)
  if (!civil || minutes === null) return null
  const hour = Math.floor(minutes / 60)
  const minute = minutes % 60
  const wallUtc = Date.UTC(civil.y, civil.m - 1, civil.d, hour, minute, 0, 0)
  const offsets = new Set<number>()
  for (const probe of [wallUtc - DAY_MS, wallUtc, wallUtc + DAY_MS]) {
    offsets.add(zoneOffsetMs(probe, formatter))
  }
  let earliest: number | null = null
  for (const offset of offsets) {
    const candidate = wallUtc - offset
    const parts = zonedParts(candidate, formatter)
    if (
      parts.year === civil.y &&
      parts.month === civil.m &&
      parts.day === civil.d &&
      parts.hour === hour &&
      parts.minute === minute &&
      parts.second === 0
    ) {
      if (earliest === null || candidate < earliest) earliest = candidate
    }
  }
  return earliest
}

function isValidDayHours(value: unknown): value is DeliveryDayHours {
  if (!value || typeof value !== 'object') return false
  const mode = (value as { mode?: unknown }).mode
  if (mode === 'closed' || mode === 'all_day') return true
  if (mode !== 'periods') return false
  const periods = (value as { periods?: unknown }).periods
  if (!Array.isArray(periods) || periods.length === 0 || periods.length > 24) return false
  return periods.every((period) => {
    if (!period || typeof period !== 'object') return false
    const open = (period as DeliveryPeriod).open
    const close = (period as DeliveryPeriod).close
    return typeof open === 'string' && typeof close === 'string' &&
      clockMinutes(open) !== null && clockMinutes(close) !== null && open !== close
  })
}

function isValidWeeklyHours(value: unknown): value is WeeklyHours {
  if (!value || typeof value !== 'object') return false
  const hours = value as Record<string, unknown>
  return DELIVERY_WEEKDAYS.every((weekday) => isValidDayHours(hours[weekday]))
}

function startsAtMidnight(value: DeliveryDayHours): boolean {
  if (value.mode === 'all_day') return true
  if (value.mode === 'closed') return false
  return value.periods.some((period) => period.open === '00:00')
}

function parseInstant(now: Date | string | number): number | null {
  let ms: number
  if (now instanceof Date) ms = now.getTime()
  else if (typeof now === 'number') ms = now
  else if (typeof now === 'string') ms = Date.parse(now)
  else return null
  return Number.isFinite(ms) ? ms : null
}

function unavailable(
  timeZone: string | null,
  evaluatedAt: string | null,
  reason: DeliveryHoursUnavailableReason,
): DeliveryHoursEvaluation {
  return {
    status: 'unavailable',
    refusalCode: 'DELIVERY_AVAILABILITY_UNAVAILABLE',
    acceptsOrdinaryDelivery: false,
    timeZone,
    evaluatedAt,
    localDate: null,
    localTime: null,
    interval: null,
    cutoffLocal: null,
    closingLocal: null,
    nextOpening: null,
    reason,
  }
}

interface RawInterval {
  start: number
  end: number
  localDate: string
  openLocal: string
  closeLocal: string
}

interface MergedInterval {
  start: number
  end: number | null
  localDate: string
  openLocal: string
  closeLocal: string | null
}

function intervalCutoffAt(interval: MergedInterval): number | null {
  if (interval.end === null) return null
  return Math.max(interval.start, interval.end - PREP_CUTOFF_MS)
}

function intervalWindow(interval: MergedInterval, formatter: ZonedPartsFormatter): DeliveryHoursWindow {
  const cutoffAt = intervalCutoffAt(interval)
  return {
    localDate: interval.localDate,
    openLocal: interval.openLocal,
    closeLocal: interval.closeLocal,
    cutoffLocal: cutoffAt === null ? null : localClockOf(cutoffAt, formatter),
    openAt: new Date(interval.start).toISOString(),
    closeAt: interval.end === null ? null : new Date(interval.end).toISOString(),
    cutoffAt: cutoffAt === null ? null : new Date(cutoffAt).toISOString(),
  }
}

/**
 * Evaluate one authoritative instant against a branch calendar.
 */
export function evaluateDeliveryHours(
  input: EvaluateDeliveryHoursInput,
): DeliveryHoursEvaluation {
  const timeZone = typeof input.timeZone === 'string' ? input.timeZone.trim() : ''
  if (!timeZone || !isValidTimeZone(timeZone)) {
    return unavailable(null, null, 'invalid_time_zone')
  }
  const formatter = createZonedPartsFormatter(timeZone)

  const nowMs = parseInstant(input.now)
  if (nowMs === null) {
    return unavailable(timeZone, null, 'invalid_decision_instant')
  }
  const evaluatedAt = new Date(nowMs).toISOString()

  if (input.weeklyHours === null || input.weeklyHours === undefined) {
    return unavailable(timeZone, evaluatedAt, 'missing_calendar')
  }
  if (!isValidWeeklyHours(input.weeklyHours)) {
    return unavailable(timeZone, evaluatedAt, 'invalid_calendar')
  }
  const weekly = input.weeklyHours

  const exceptionMap = new Map<string, DeliveryDayHours>()
  for (const exception of input.exceptions ?? []) {
    if (!parseCivilDay(exception.localDate) || !isValidDayHours(exception.hours)) {
      return unavailable(timeZone, evaluatedAt, 'invalid_calendar')
    }
    exceptionMap.set(exception.localDate, exception.hours)
  }

  const localDate = localDateOf(nowMs, formatter)
  if (!parseCivilDay(localDate)) {
    return unavailable(timeZone, evaluatedAt, 'unresolved_local_boundary')
  }
  const localTime = localTimeOf(nowMs, formatter)

  const requestedLookahead = input.maxLookaheadDays ?? DEFAULT_HOURS_LOOKAHEAD_DAYS
  const lookahead = Number.isFinite(requestedLookahead)
    ? Math.min(MAX_HOURS_LOOKAHEAD_DAYS, Math.max(1, Math.trunc(requestedLookahead)))
    : DEFAULT_HOURS_LOOKAHEAD_DAYS

  const firstDate = addCivilDays(localDate, -2)
  const lastDate = addCivilDays(localDate, lookahead + 1)
  let unresolvedBoundary = false

  const dayStartCache = new Map<string, number | null>()
  const dayStart = (day: string): number | null => {
    if (dayStartCache.has(day)) return dayStartCache.get(day) ?? null
    const resolved = wallTimeToEpochMs(day, '00:00', formatter)
    dayStartCache.set(day, resolved)
    return resolved
  }

  const rawIntervals: RawInterval[] = []
  let day = firstDate
  while (day <= lastDate) {
    const weekday = DELIVERY_WEEKDAYS[weekdayIndex(day)] as DeliveryWeekday
    const exception = exceptionMap.get(day)
    const hours = exception ?? weekly[weekday]
    if (hours.mode === 'all_day') {
      const start = dayStart(day)
      const end = dayStart(addCivilDays(day, 1))
      if (start === null || end === null) unresolvedBoundary = true
      else if (end > start) {
        rawIntervals.push({ start, end, localDate: day, openLocal: '00:00', closeLocal: '00:00' })
      }
    } else if (hours.mode === 'periods') {
      for (const period of hours.periods) {
        const openMinutes = clockMinutes(period.open)
        const closeMinutes = clockMinutes(period.close)
        if (openMinutes === null || closeMinutes === null) {
          unresolvedBoundary = true
          continue
        }
        const start = wallTimeToEpochMs(day, period.open, formatter)
        const closeDay = closeMinutes <= openMinutes ? addCivilDays(day, 1) : day
        const end = wallTimeToEpochMs(closeDay, period.close, formatter)
        if (start === null || end === null) {
          unresolvedBoundary = true
          continue
        }
        if (end <= start) {
          unresolvedBoundary = true
          continue
        }
        rawIntervals.push({
          start,
          end,
          localDate: day,
          openLocal: period.open,
          closeLocal: period.close,
        })
      }
    }
    day = addCivilDays(day, 1)
  }

  if (unresolvedBoundary) {
    return unavailable(timeZone, evaluatedAt, 'unresolved_local_boundary')
  }

  // A dated replacement on a date suppresses incoming overnight carryover on
  // that date; the incoming interval is truncated at that date's local midnight.
  for (const interval of rawIntervals) {
    const nextDate = addCivilDays(interval.localDate, 1)
    if (!exceptionMap.has(nextDate)) continue
    const boundary = dayStart(nextDate)
    if (boundary === null) {
      return unavailable(timeZone, evaluatedAt, 'unresolved_local_boundary')
    }
    if (interval.end > boundary) {
      interval.end = boundary
      interval.closeLocal = '00:00'
    }
  }

  rawIntervals.sort((left, right) => left.start - right.start || left.end - right.end)
  const merged: MergedInterval[] = []
  for (const interval of rawIntervals) {
    const current = merged[merged.length - 1]
    if (current && current.end !== null && interval.start <= current.end) {
      if (interval.end > current.end) {
        current.end = interval.end
        current.closeLocal = interval.closeLocal
      }
      continue
    }
    merged.push({
      start: interval.start,
      end: interval.end,
      localDate: interval.localDate,
      openLocal: interval.openLocal,
      closeLocal: interval.closeLocal,
    })
  }

  // Continuous weekly service has no artificial midnight closing boundary.
  const rangeEnd = dayStart(addCivilDays(lastDate, 1))
  if (rangeEnd === null) {
    return unavailable(timeZone, evaluatedAt, 'unresolved_local_boundary')
  }
  const tail = merged[merged.length - 1]
  if (tail && tail.end === rangeEnd) {
    const nextDate = addCivilDays(lastDate, 1)
    const nextException = exceptionMap.get(nextDate)
    const nextWeekday = DELIVERY_WEEKDAYS[weekdayIndex(nextDate)] as DeliveryWeekday
    const nextHours = nextException ?? weekly[nextWeekday]
    if (startsAtMidnight(nextHours)) {
      tail.end = null
      tail.closeLocal = null
      const todayStart = dayStart(localDate)
      // Normalize only an ongoing run anchored at the synthetic horizon start.
      // Preserve future starts and known partial-day or same-day starts.
      if (todayStart !== null && tail.start < todayStart) {
        const horizonStart = dayStart(firstDate)
        if (horizonStart !== null && tail.start === horizonStart) {
          tail.start = todayStart
          tail.localDate = localDate
          tail.openLocal = '00:00'
        }
      }
    }
  }

  let current: MergedInterval | null = null
  let mostRecentClosed: MergedInterval | null = null
  for (const interval of merged) {
    if (interval.start > nowMs) break
    if (interval.end === null || nowMs < interval.end) {
      if (nowMs >= interval.start) current = interval
      break
    }
    mostRecentClosed = interval
  }

  const future = merged.find((interval) => interval.start > nowMs) ?? null
  const nextOpening = future ? intervalWindow(future, formatter) : null

  if (!current) {
    let cutoffLocal: string | null = null
    let closingLocal: string | null = null
    if (
      mostRecentClosed &&
      mostRecentClosed.end !== null &&
      localDateOf(mostRecentClosed.end, formatter) === localDate
    ) {
      const closedWindow = intervalWindow(mostRecentClosed, formatter)
      cutoffLocal = closedWindow.cutoffLocal
      closingLocal = closedWindow.closeLocal
    }
    return {
      status: 'closed',
      refusalCode: 'DELIVERY_BRANCH_CLOSED',
      acceptsOrdinaryDelivery: false,
      timeZone,
      evaluatedAt,
      localDate,
      localTime,
      interval: null,
      cutoffLocal,
      closingLocal,
      nextOpening,
      reason: null,
    }
  }

  const cutoffAt = intervalCutoffAt(current)
  const window = intervalWindow(current, formatter)
  const interval: DeliveryHoursInterval = {
    localDate: window.localDate,
    openLocal: window.openLocal,
    closeLocal: window.closeLocal,
    cutoffLocal: window.cutoffLocal,
    openAt: window.openAt,
    closeAt: window.closeAt,
    cutoffAt: window.cutoffAt,
  }

  if (cutoffAt === null) {
    return {
      status: 'open',
      refusalCode: null,
      acceptsOrdinaryDelivery: true,
      timeZone,
      evaluatedAt,
      localDate,
      localTime,
      interval,
      cutoffLocal: null,
      closingLocal: null,
      nextOpening: null,
      reason: null,
    }
  }

  if (nowMs < cutoffAt) {
    return {
      status: 'open',
      refusalCode: null,
      acceptsOrdinaryDelivery: true,
      timeZone,
      evaluatedAt,
      localDate,
      localTime,
      interval,
      cutoffLocal: interval.cutoffLocal,
      closingLocal: interval.closeLocal,
      nextOpening,
      reason: null,
    }
  }

  return {
    status: 'cutoff',
    refusalCode: 'DELIVERY_PREP_CUTOFF',
    acceptsOrdinaryDelivery: false,
    timeZone,
    evaluatedAt,
    localDate,
    localTime,
    interval,
    cutoffLocal: interval.cutoffLocal,
    closingLocal: interval.closeLocal,
    nextOpening,
    reason: null,
  }
}
