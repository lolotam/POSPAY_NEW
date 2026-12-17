/** @jest-environment node */
import { calendarDays, localCalendar, bindDays } from '../calendar'
import { yearSlices } from '../allowances'
import { resolveShift } from '@/lib/attendance/roster-time'
jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({}))

test('inclusive Gregorian days, leap and cap before expansion', () => {
  expect(calendarDays('2028-02-28', '2028-03-01')).toEqual(['2028-02-28', '2028-02-29', '2028-03-01'])
  expect(calendarDays('2028-01-01', '2028-12-31')).toHaveLength(366)
  expect(() => calendarDays('2028-01-01', '2029-01-01')).toThrow('ROSTER_DAY_LIMIT')
  expect(yearSlices(calendarDays('2026-12-31', '2027-01-02'))).toEqual([{ year: 2026, days: 1 }, { year: 2027, days: 2 }])
})
test('local seven-date boundary and fallback independent of DST', () => {
  const now = '2026-12-13T20:30:00Z'
  expect(localCalendar(now, 'Asia/Dubai', 'UTC')).toMatchObject({ today: '2026-12-14', earliest: '2026-12-07' })
  expect(localCalendar(now, 'bad', 'bad')).toMatchObject({ today: '2026-12-13', earliest: '2026-12-06' })
  for (const day of ['2026-03-08', '2026-11-01']) {
    expect(localCalendar(day + 'T05:01:00Z', null, 'America/New_York').today).toBe(day)
    expect(calendarDays(day, day)).toEqual([day])
  }
})
test('overnight binds only the start and preserves the day off', () => {
  const shift = resolveShift('2026-12-31', { startTime: '22:00', endTime: '03:00', branchTimeZone: null, tenantTimeZone: 'UTC' })
  if (!shift.startsAt) throw Error('shift')
  const rows = bindDays(['2026-12-31', '2027-01-01'], [{ ...shift, id: 'shift', definitionId: 'x', definitionVersion: 1, cancelledAt: null }])
  expect(rows).toMatchObject([{ day: '2026-12-31', occurrenceId: 'shift' }, { day: '2027-01-01', occurrenceId: null }])
  expect(rows[0].bindingRevision).not.toBe(rows[1].bindingRevision)
})
