/**
 * The instants of a civil day (or a range of civil days) in a time zone.
 *
 * A report asks for "2026-12-14". The day starts and ends where the business
 * is, not where the server runs: in Asia/Kuwait that day starts at
 * 2026-12-13T21:00:00Z. The bounds include both the next midnight
 * (exclusive) and the last whole millisecond of the final day (inclusive).
 *
 * No imports: the module is pure and usable from the client too.
 */

const CIVIL_DAY = /^(\d{4})-(\d{2})-(\d{2})$/

function parseCivilDay(value: string): { y: number; m: number; d: number } {
  const match = CIVIL_DAY.exec(value.trim().slice(0, 10))
  if (!match) throw new RangeError(`Not a civil day: ${value}`)
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(Date.UTC(y, m - 1, d))
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    throw new RangeError(`Not a civil day: ${value}`)
  }
  return { y, m, d }
}

/** The offset of the zone at an instant, in milliseconds (east is positive). */
function zoneOffsetMs(instantMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(instantMs))
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'))
  return asUtc - Math.floor(instantMs / 1000) * 1000
}

/** The first instant of a civil day in a zone. */
export function startOfZonedDay(day: string, timeZone: string): Date {
  const { y, m, d } = parseCivilDay(day)
  const wallAsUtc = Date.UTC(y, m - 1, d)
  // Two passes settle the offset for a wall time next to a change of offset.
  let guess = wallAsUtc - zoneOffsetMs(wallAsUtc, timeZone)
  guess = wallAsUtc - zoneOffsetMs(guess, timeZone)
  return new Date(guess)
}

/** The civil day after the given one, as YYYY-MM-DD. */
function nextCivilDay(day: string): string {
  const { y, m, d } = parseCivilDay(day)
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
}

/** Use endExclusive for timestamp comparisons at database precision. */
export function zonedDayBounds(
  fromDay: string,
  toDay: string,
  timeZone: string,
): { start: Date; end: Date; endExclusive: Date } {
  const start = startOfZonedDay(fromDay, timeZone)
  const endExclusive = startOfZonedDay(nextCivilDay(toDay), timeZone)
  return { start, end: new Date(endExclusive.getTime() - 1), endExclusive }
}
