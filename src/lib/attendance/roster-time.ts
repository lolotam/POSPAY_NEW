import { resolveEffectiveTimeZone } from '@/lib/utils/date-format'
import { exceedsRosterDays } from './limits'

const dayMs = 86400000
type Dates = { date: string } | { from: string; to: string; weekdays: number[] }
export function expandDates(input: Dates) {
  if ('date' in input) return [input.date]
  const days: string[] = []
  const end = Date.parse(input.to)
  const start = Date.parse(input.from)
  if (exceedsRosterDays(input)) throw new ShiftTimeError('ROSTER_DAY_LIMIT')
  for (let ms = start; ms <= end; ms += dayMs) {
    const day = new Date(ms)
    if (input.weekdays.includes(day.getUTCDay() || 7)) days.push(day.toISOString().slice(0, 10))
  }
  return days
}

type Clocks = { startTime: string; endTime: string; branchTimeZone: string | null; tenantTimeZone: string }
type Endpoint = 'start' | 'end'
export type OffsetChoice = { date: string; endpoint: Endpoint; offsets: number[] }
export class ShiftTimeError extends Error { }

export function resolveShift(workingDate: string, clocks: Clocks, offsets: Partial<Record<Endpoint, number>> = {}) {
  const timeZone = resolveEffectiveTimeZone(clocks)
  const { startTime, endTime } = clocks
  const endDate = endTime < startTime
    ? new Date(Date.parse(workingDate) + dayMs).toISOString().slice(0, 10) : workingDate
  if (endDate < workingDate || startTime === endTime) throw new ShiftTimeError('INVALID_INTERVAL')
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone, calendar: 'gregory', numberingSystem: 'latn', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  })
  function wall(ms: number) {
    const p = Object.fromEntries(formatter.formatToParts(ms).map(part => [part.type, part.value]))
    return Date.parse(p.year.padStart(4, '0') + '-' + p.month + '-' + p.day + 'T' + p.hour + ':' + p.minute + ':' + p.second + 'Z')
  }
  const choices: OffsetChoice[] = []
  function resolve(endpoint: Endpoint, date: string, time: string) {
    const local = Date.parse(date + 'T' + time + ':00Z')
    // Sample both sides of a transition, then prove each proposed instant maps back exactly.
    const candidates = new Set<number>()
    for (const probe of [local - dayMs, local, local + dayMs]) {
      const delta = wall(probe) - probe
      if (delta % 60000 === 0 && wall(local - delta) === local) candidates.add(delta / 60000)
    }
    const valid = [...candidates].sort((a, b) => b - a)
    if (!valid.length) throw new ShiftTimeError('NONEXISTENT_TIME')
    const offset = offsets[endpoint]
    if (offset !== undefined && !candidates.has(offset)) throw new ShiftTimeError('INVALID_OFFSET')
    if (offset === undefined && valid.length > 1) choices.push({ date: workingDate, endpoint, offsets: valid })
    const minutes = offset ?? valid[0]
    return { minutes, instant: new Date(local - minutes * 60000) }
  }
  const start = resolve('start', workingDate, startTime)
  const end = resolve('end', endDate, endTime)
  if (choices.length) return { choices }
  if (start.instant >= end.instant) throw new ShiftTimeError('INVALID_INTERVAL')
  return { workingDate, endDate, timeZone, startTime, endTime, startOffsetMinutes: start.minutes,
    endOffsetMinutes: end.minutes, startsAt: start.instant, endsAt: end.instant }
}
