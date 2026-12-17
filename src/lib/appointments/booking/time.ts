import { isValidTimeZone } from '@/lib/branches/timezone'

const minute = 60_000
const day = 86_400_000

function wallClock(timeZone: string) {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone, calendar: 'gregory', numberingSystem: 'latn', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  })
  return (instant: number) => {
    const p = Object.fromEntries(formatter.formatToParts(instant).map(part => [part.type, part.value]))
    return Date.parse(`${p.year.padStart(4, '0')}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`)
  }
}

export function resolveBookingTime(input: { scheduledDate: string; scheduledTime: string; offsetMinutes?: number },
  timeZone: string | null | undefined) {
  if (!timeZone || !isValidTimeZone(timeZone)) return { code: 'INVALID_TIME_ZONE' } as const
  const local = Date.parse(`${input.scheduledDate}T${input.scheduledTime}:00Z`)
  const wall = wallClock(timeZone)
  const offsets = [...new Set([local - day, local, local + day].map(probe => (wall(probe) - probe) / minute))]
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
    while (start < target + 2 * day) {
      const offset = wall(start) - start
      let end = start + step
      if (wall(end) - end !== offset) {
        let lo = start
        while (end - lo > 1000) {
          const mid = lo + Math.floor((end - lo) / 2000) * 1000
          if (wall(mid) - mid === offset) lo = mid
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

export function bookingTimes(startsAt: Date, lines: readonly { durationMinutes: number; bufferMinutes: number }[]) {
  const durationMinutes = lines.reduce((total, line) => total + line.durationMinutes, 0)
  const bufferMinutes = lines.reduce((total, line) => total + line.bufferMinutes, 0)
  const serviceEndsAt = new Date(startsAt.getTime() + durationMinutes * minute)
  const blockedUntil = new Date(serviceEndsAt.getTime() + bufferMinutes * minute)
  return { durationMinutes, bufferMinutes, serviceEndsAt, blockedUntil }
}
