import { startOfZonedDay, zonedDayBounds } from '../zoned-day-bounds'

describe('zonedDayBounds', () => {
  it('starts a Kuwait day at 21:00 UTC of the day before', () => {
    expect(startOfZonedDay('2026-12-14', 'Asia/Kuwait').toISOString()).toBe('2026-12-13T21:00:00.000Z')
  })

  it('puts a sale at 00:30 Kuwait time inside the new day and a sale at 23:30 inside the old one', () => {
    const { start, end, endExclusive } = zonedDayBounds('2026-12-14', '2026-12-14', 'Asia/Kuwait')
    const justAfterMidnight = new Date('2026-12-13T21:30:00Z') // 00:30 on 14 Dec in Kuwait
    const lateEvening = new Date('2026-12-13T20:30:00Z') // 23:30 on 13 Dec in Kuwait
    expect(justAfterMidnight >= start && justAfterMidnight <= end).toBe(true)
    expect(lateEvening >= start).toBe(false)
    expect(end.toISOString()).toBe('2026-12-14T20:59:59.999Z')
    expect(endExclusive.toISOString()).toBe('2026-12-14T21:00:00.000Z')
    expect(end.getTime()).toBe(endExclusive.getTime() - 1)
  })

  it('spans a range of days and crosses a month end', () => {
    const { start, end, endExclusive } = zonedDayBounds('2026-12-30', '2026-12-31', 'Asia/Kuwait')
    expect(start.toISOString()).toBe('2026-12-29T21:00:00.000Z')
    expect(end.toISOString()).toBe('2026-12-31T20:59:59.999Z')
    expect(endExclusive.toISOString()).toBe('2026-12-31T21:00:00.000Z')
    expect(end.getTime()).toBe(endExclusive.getTime() - 1)
  })

  it('ends at the next local midnight across both New York clock changes', () => {
    const spring = zonedDayBounds('2026-03-08', '2026-03-08', 'America/New_York')
    expect(spring.start.toISOString()).toBe('2026-03-08T05:00:00.000Z')
    expect(spring.endExclusive.toISOString()).toBe('2026-03-09T04:00:00.000Z')
    expect(spring.end.getTime()).toBe(spring.endExclusive.getTime() - 1)
    const fall = zonedDayBounds('2026-11-01', '2026-11-01', 'America/New_York')
    expect(fall.start.toISOString()).toBe('2026-11-01T04:00:00.000Z')
    expect(fall.endExclusive.toISOString()).toBe('2026-11-02T05:00:00.000Z')
    expect(fall.end.getTime()).toBe(fall.endExclusive.getTime() - 1)
  })

  it('follows a zone behind UTC and a zone with daylight saving', () => {
    expect(startOfZonedDay('2026-12-14', 'America/New_York').toISOString()).toBe('2026-12-14T05:00:00.000Z')
    expect(startOfZonedDay('2026-07-14', 'America/New_York').toISOString()).toBe('2026-07-14T04:00:00.000Z')
  })

  it('handles UTC midnight-to-midnight bounds cleanly', () => {
    const utc = zonedDayBounds('2026-12-14', '2026-12-14', 'UTC')
    expect(utc.start.toISOString()).toBe('2026-12-14T00:00:00.000Z')
    expect(utc.end.toISOString()).toBe('2026-12-14T23:59:59.999Z')
    expect(utc.endExclusive.toISOString()).toBe('2026-12-15T00:00:00.000Z')
    expect(utc.end.getTime()).toBe(utc.endExclusive.getTime() - 1)
  })

  it('rejects a value that is not a civil day', () => {
    expect(() => startOfZonedDay('2026-02-30', 'Asia/Kuwait')).toThrow(RangeError)
    expect(() => startOfZonedDay('2026-13-01', 'Asia/Kuwait')).toThrow(RangeError)
    expect(() => startOfZonedDay('2026-00-15', 'Asia/Kuwait')).toThrow(RangeError)
    expect(() => startOfZonedDay('yesterday', 'Asia/Kuwait')).toThrow(RangeError)
  })
})
