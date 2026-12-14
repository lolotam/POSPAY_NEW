import { startOfZonedDay, zonedDayBounds } from '../zoned-day-bounds'

describe('zonedDayBounds', () => {
  it('starts a Kuwait day at 21:00 UTC of the day before', () => {
    expect(startOfZonedDay('2026-12-14', 'Asia/Kuwait').toISOString()).toBe('2026-12-13T21:00:00.000Z')
  })

  it('puts a sale at 00:30 Kuwait time inside the new day and a sale at 23:30 inside the old one', () => {
    const { start, end } = zonedDayBounds('2026-12-14', '2026-12-14', 'Asia/Kuwait')
    const justAfterMidnight = new Date('2026-12-13T21:30:00Z') // 00:30 on 14 Dec in Kuwait
    const lateEvening = new Date('2026-12-13T20:30:00Z') // 23:30 on 13 Dec in Kuwait
    expect(justAfterMidnight >= start && justAfterMidnight <= end).toBe(true)
    expect(lateEvening >= start).toBe(false)
    expect(end.toISOString()).toBe('2026-12-14T20:59:59.999Z')
  })

  it('spans a range of days and crosses a month end', () => {
    const { start, end } = zonedDayBounds('2026-12-30', '2026-12-31', 'Asia/Kuwait')
    expect(start.toISOString()).toBe('2026-12-29T21:00:00.000Z')
    expect(end.toISOString()).toBe('2026-12-31T20:59:59.999Z')
  })

  it('follows a zone behind UTC and a zone with daylight saving', () => {
    expect(startOfZonedDay('2026-12-14', 'America/New_York').toISOString()).toBe('2026-12-14T05:00:00.000Z')
    expect(startOfZonedDay('2026-07-14', 'America/New_York').toISOString()).toBe('2026-07-14T04:00:00.000Z')
  })

  it('rejects a value that is not a civil day', () => {
    expect(() => startOfZonedDay('2026-02-30', 'Asia/Kuwait')).toThrow(RangeError)
    expect(() => startOfZonedDay('yesterday', 'Asia/Kuwait')).toThrow(RangeError)
  })
})
