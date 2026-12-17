import { bookingDayBounds, bookingTimes, resolveBookingTime } from '../time'

test('resolves both fold choices and requires a verified offset', () => {
  const wall = { scheduledDate: '2026-11-01', scheduledTime: '01:30' }
  expect(resolveBookingTime(wall, 'America/New_York')).toEqual({ code: 'OFFSET_REQUIRED', offsets: [-240, -300] })
  expect(resolveBookingTime({ ...wall, offsetMinutes: -300 }, 'America/New_York')).toMatchObject({
    startsAt: new Date('2026-11-01T06:30:00Z'), offsetMinutes: -300,
  })
  expect(resolveBookingTime({ ...wall, offsetMinutes: -301 }, 'America/New_York')).toEqual({ code: 'INVALID_OFFSET' })
})

test('rejects spring gaps and invalid raw tenant zones', () => {
  const wall = { scheduledDate: '2026-03-08', scheduledTime: '02:30' }
  expect(resolveBookingTime(wall, 'America/New_York')).toEqual({ code: 'NONEXISTENT_TIME' })
  for (const zone of [null, '', '+03:00', 'Asia/Invalid']) {
    expect(resolveBookingTime(wall, zone)).toEqual({ code: 'INVALID_TIME_ZONE' })
  }
})

test.each([['Etc/GMT+12', -720], ['Pacific/Kiritimati', 840]] as const)('accepts the supported boundary in %s', (zone, offset) => {
  const wall = { scheduledDate: '2026-12-17', scheduledTime: '09:00' }
  expect(resolveBookingTime({ ...wall, offsetMinutes: offset }, zone)).toMatchObject({ offsetMinutes: offset })
  expect(resolveBookingTime({ ...wall, offsetMinutes: offset + (offset < 0 ? -1 : 1) }, zone)).toEqual({ code: 'INVALID_OFFSET' })
})

test.each([
  ['2023-03-26', 'Asia/Beirut', '2023-03-25T22:00:00Z', '2023-03-26T21:00:00Z'],
  ['2023-11-05', 'America/Havana', '2023-11-05T04:00:00Z', '2023-11-06T05:00:00Z'],
  ['2011-12-30', 'Pacific/Apia', '2011-12-30T10:00:00Z', '2011-12-30T10:00:00Z'],
])('bounds %s in %s independently', (day, zone, start, end) => {
  expect(bookingDayBounds(day, zone)).toEqual({ start: new Date(start), end: new Date(end) })
})

test('sums elapsed duration and cleanup without changing the captured instant on a zone edit', () => {
  const wall = { scheduledDate: '2026-12-17', scheduledTime: '23:45' }
  const captured = resolveBookingTime(wall, 'Asia/Kuwait')
  const moved = resolveBookingTime(wall, 'Asia/Beirut')
  expect(moved).toMatchObject({ startsAt: new Date('2026-12-17T21:45:00Z') })
  expect(captured).toMatchObject({ startsAt: new Date('2026-12-17T20:45:00Z') })
  expect(bookingTimes(new Date('2026-12-17T20:45:15Z'), [
    { durationMinutes: 10, bufferMinutes: 0 }, { durationMinutes: 8, bufferMinutes: 5 },
  ])).toEqual({ durationMinutes: 18, bufferMinutes: 5,
    serviceEndsAt: new Date('2026-12-17T21:03:15Z'), blockedUntil: new Date('2026-12-17T21:08:15Z') })
})
