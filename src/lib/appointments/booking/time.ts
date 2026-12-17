import { isValidTimeZone } from '@/lib/branches/timezone'

const minute = 60_000
const day = 86_400_000

function wallClock(timeZone: string) {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone, calendar: 'gregory', numberingSystem: 'latn', hourCycle: 'h23',
    era: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  })
  return (instant: number) => {
    const p = Object.fromEntries(formatter.formatToParts(instant).map(part => [part.type, part.value]))
    const date = new Date(0)
    date.setUTCFullYear(p.era === 'BC' ? 1 - Number(p.year) : Number(p.year), Number(p.month) - 1, Number(p.day))
    date.setUTCHours(Number(p.hour), Number(p.minute), Number(p.second))
    return date.getTime()
  }
}

function offsetAt(wall: (instant: number) => number, instant: number) {
  const offset = wall(instant) - instant
  if (!Number.isFinite(offset)) throw new RangeError('Could not resolve civil time offset')
  return offset
}

export function resolveBookingTime(input: { scheduledDate: string; scheduledTime: string; offsetMinutes?: number },
  timeZone: string | null | undefined) {
  if (!timeZone || !isValidTimeZone(timeZone)) return { code: 'INVALID_TIME_ZONE' } as const
  const local = Date.parse(`${input.scheduledDate}T${input.scheduledTime}:00Z`)
  const wall = wallClock(timeZone)
  const offsets = [...new Set([local - day, local, local + day].map(probe => offsetAt(wall, probe) / minute))]
    .filter(offset => Number.isInteger(offset) && offset >= -720 && offset <= 840 && wall(local - offset * minute) === local)
    .sort((a, b) => b - a)
  if (!offsets.length) return { code: 'NONEXISTENT_TIME' } as const
  if (input.offsetMinutes !== undefined && !offsets.includes(input.offsetMinutes)) return { code: 'INVALID_OFFSET' } as const
  if (input.offsetMinutes === undefined && offsets.length > 1) return { code: 'OFFSET_REQUIRED', offsets } as const
  const offsetMinutes = input.offsetMinutes ?? offsets[0]
  return { startsAt: new Date(local - offsetMinutes * minute), timeZone, offsetMinutes }
}

export function bookingDayBounds(label: string, timeZone: string) {
  const wall = wallClock(timeZone)
  function dayStart(target: number) {
    // Walk constant-offset intervals so a backward transition crossing midnight
    // cannot hide the first occurrence of the requested date.
    const step = day / 4
    let start = target - 2 * day
    let intervals = 0
    while (start < target + 2 * day) {
      if (++intervals > 64) throw new RangeError('Too many civil time intervals')
      const offset = offsetAt(wall, start)
      let end = start + step
      if (offsetAt(wall, end) !== offset) {
        let lo = start
        let probes = 0
        while (end - lo > 1000) {
          if (++probes > 16) throw new RangeError('Could not converge on a civil time transition')
          const mid = lo + Math.floor((end - lo) / 2000) * 1000
          if (offsetAt(wall, mid) === offset) lo = mid
          else end = mid
        }
      }
      const first = Math.max(start, target - offset)
      if (first < end) return new Date(first)
      start = end
    }
    throw new RangeError('Could not resolve civil day bounds')
  }
  const midnight = Date.parse(`${label}T00:00:00Z`)
  return { start: dayStart(midnight), end: dayStart(midnight + day) }
}

export function bookingLocalDate(instant: Date, timeZone: string) {
  const seconds = Math.floor(instant.getTime() / 1000) * 1000
  return new Date(wallClock(timeZone)(seconds)).toISOString().slice(0, 10)
}

export function bookingDateWindow(now: Date, tenantZone: string) {
  const [year, month, date] = bookingLocalDate(now, tenantZone).split('-').map(Number)
  const edge = (years: number, extraDays = 0) => {
    const lastDay = new Date(Date.UTC(year + years, month, 0)).getUTCDate()
    return new Date(Date.UTC(year + years, month - 1, Math.min(date, lastDay) + extraDays)).toISOString().slice(0, 10)
  }
  return { first: edge(-1), last: edge(2), overnightDay: edge(2, 1) }
}

export function bookingTimes(startsAt: Date, lines: readonly { durationMinutes: number; bufferMinutes: number }[]) {
  const durationMinutes = lines.reduce((total, line) => total + line.durationMinutes, 0)
  const bufferMinutes = lines.reduce((total, line) => total + line.bufferMinutes, 0)
  const serviceEndsAt = new Date(startsAt.getTime() + durationMinutes * minute)
  const blockedUntil = new Date(serviceEndsAt.getTime() + bufferMinutes * minute)
  return { durationMinutes, bufferMinutes, serviceEndsAt, blockedUntil }
}
