import { expandDates, resolveShift } from '../roster-time'
import { previewSchema, shiftSchema } from '@/lib/validation/schemas/attendance'

const weekly = { from: '2026-12-20', to: '2027-01-02', weekdays: [7, 2] }
const night = { startTime: '20:00', endTime: '02:00', tenantTimeZone: 'Asia/Kuwait', branchTimeZone: null }

test('inclusive ISO weekdays and Gregorian leap dates are independent of the host zone', () => {
  expect(expandDates(weekly)).toEqual(['2026-12-20', '2026-12-22', '2026-12-27', '2026-12-29'])
  expect(expandDates({ from: '2028-02-28', to: '2028-03-01', weekdays: [2] })).toEqual(['2028-02-29'])
  expect(expandDates({ date: '2028-02-29' })).toEqual(['2028-02-29'])
})

test('takes the branch, tenant then Kuwait and advances midnight before resolving the offset', () => {
  expect(resolveShift('2026-12-31', { ...night, branchTimeZone: 'Asia/Dubai', endTime: '00:00' }))
    .toMatchObject({ workingDate: '2026-12-31', endDate: '2027-01-01', startOffsetMinutes: 240,
      endOffsetMinutes: 240, endsAt: new Date('2026-12-31T20:00Z') })
  expect(resolveShift('2026-12-31', { ...night, tenantTimeZone: 'UTC', branchTimeZone: 'invalid' }))
    .toMatchObject({ timeZone: 'UTC', startsAt: new Date('2026-12-31T20:00Z') })
  expect(resolveShift('2026-12-31', { ...night, tenantTimeZone: 'invalid' }))
    .toMatchObject({ timeZone: 'Asia/Kuwait', endsAt: new Date('2026-12-31T23:00Z') })
})

test('gaps, folds, wrong offsets and reversed instants fail closed', () => {
  const clocks = { ...night, branchTimeZone: 'America/New_York', startTime: '01:30', endTime: '03:30' }
  expect(() => resolveShift('2026-03-08', { ...clocks, startTime: '02:30' })).toThrow('NONEXISTENT_TIME')
  const day = '2026-11-01'
  expect(resolveShift(day, clocks)).toEqual({ choices: [{ date: day, endpoint: 'start', offsets: [-240, -300] }] })
  expect(() => resolveShift(day, clocks, { start: 60 })).toThrow('INVALID_OFFSET')
  expect(resolveShift(day, clocks, { start: -240 })).toMatchObject({ startsAt: new Date('2026-11-01T05:30Z') })
  expect(resolveShift(day, clocks, { start: -300 })).toMatchObject({ startsAt: new Date('2026-11-01T06:30Z') })
  expect(() => resolveShift(day, { ...clocks, endTime: '01:45' }, { start: -300, end: -240 })).toThrow('INVALID_INTERVAL')
  expect(resolveShift('2026-10-31', { ...clocks, startTime: '20:00', endTime: '01:30' }, { end: -300 }))
    .toMatchObject({ startOffsetMinutes: -240, endOffsetMinutes: -300, endDate: day })
})

const id = '11111111-1111-4111-8111-111111111111'
const intent = { action: 'publish', branchId: id, definitionId: id, definitionVersion: 1, userIds: [id] }
test.each([{ date: '2026-02-29' }, { ...weekly, weekdays: [1, 1] }, { ...weekly, weekdays: [] },
  { ...weekly, to: weekly.from, weekdays: [2] }, { ...weekly, to: '2026-01-01' }, { ...weekly, date: weekly.from },
  { ...weekly, userIds: [id, id] }, { ...weekly, tenantId: id }, { ...weekly, previewRevision: id },
  { ...weekly, userIds: [] }, { ...weekly, to: '2099-01-01' }])('rejects invalid expansion %j', invalid => {
  expect(previewSchema.safeParse({ ...intent, ...invalid }).success).toBe(false)
})

test.each([{ name: ' ' }, { endTime: '20:00' }, { startTime: '24:00' }, { retired: true }, { expectedVersion: 1 }])(
  'strict definition %j', invalid => {
    expect(shiftSchema.safeParse({ branchId: id, name: 'Night', expectedVersion: 0, retired: false,
      startTime: '20:00', endTime: '02:00', ...invalid }).success).toBe(false)
  })
