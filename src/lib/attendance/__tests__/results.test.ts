/** @jest-environment node */
import { projectResults, type Assignment, type Visit } from '../results'

jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({}))

function point(time: string, date = '2026-12-31') {
  return { at: date + 'T' + time + 'Z', localDate: date, localTime: time, timeZone: 'UTC', offsetMinutes: 0 }
}
const shift: Assignment = {
  id: 'day', name: 'Day', start: point('09:00:00'), end: point('17:00:00'), graceMinutes: 5,
  policyVersion: 1, definitionId: 'daytime', definitionVersion: 1, cancelledAt: null,
}
const night = { ...shift, id: 'night', start: point('22:00:00'), end: point('06:00:00', '2027-01-01') }
function punch(p: ReturnType<typeof point>) {
  return { ...p, id: p.at, recordedAt: p.at, occurredAt: p.at, source: 'qr' as const,
    check: 'checked' as const, correctionId: null, areaVersion: 1 }
}
function visit(start: string, end?: string, date?: string): Visit {
  return { kind: 'interval', id: start, start: punch(point(start)), end: end ? punch(point(end, date)) : null }
}
const now = '2027-01-02T00:00:00Z'
const project = (visits: Visit[], shifts = [shift], asOf = now) => projectResults(shifts, visits, asOf)

test('the repeated hour uses instants even when both local clocks read 01:30', () => {
  const start = { ...point('01:30:00', '2026-11-01'), at: '2026-11-01T05:30:00Z',
    timeZone: 'America/New_York', offsetMinutes: -240 }
  const end = { ...start, at: '2026-11-01T06:30:00Z', offsetMinutes: -300 }
  const [row] = project([{ kind: 'interval', id: 'fall', start: punch(start), end: punch(end) }],
    [{ ...shift, start, end: { ...end, localTime: '02:30:00', at: '2026-11-01T07:30:00Z' } }])
  expect(row).toMatchObject({ workedMinutes: 60, scheduledUs: '7200000000', earlyMinutes: 55 })
})

test('independent grace, exact remainders, and no offsetting', () => {
  expect(project([visit('09:07:00', '16:49:00')])[0]).toMatchObject({
    state: 'complete', workedMinutes: 462, lateMinutes: 2, earlyMinutes: 6, scheduledUs: '28800000000',
  })
  expect(project([visit('09:03:59', '16:58:00')], [{ ...shift, graceMinutes: 2 }])[0])
    .toMatchObject({ lateMinutes: 1, earlyMinutes: 0 })
  expect(project([visit('09:05:59.999999', '16:54:00')])[0]).toMatchObject({ lateMinutes: 0, earlyMinutes: 1 })
})

test('sums elapsed microseconds once, includes early and extra work, excludes gaps', () => {
  const a = visit('08:55:00.000001', '12:00:00')
  const b = visit('12:59:59.999999', '17:05:00')
  const [row] = project([b, a])
  expect(row).toMatchObject({ workedUs: '25800000000', gapsUs: '3599999999', workedMinutes: 430,
    lateMinutes: 0, earlyMinutes: 0, firstIn: a.start, lastOut: b.end })
  expect(project([a, b], [shift], '2027-01-03T12:00:00Z')[0].revision).toBe(row.revision)
  expect(project([a, { ...b, id: 'other' }])[0].revision).not.toBe(row.revision)
  expect(project([a, { ...b, start: { ...b.start, correctionId: 'changed' } }])[0].revision).not.toBe(row.revision)
})

test('overnight break crosses a month, remains on start date and counts a gap adjustment once', () => {
  const adjustment: Visit = { kind: 'visit', id: 'extra', start: punch(point('01:00:00', '2027-01-01')),
    end: punch(point('05:52:00', '2027-01-01')) }
  expect(project([visit('22:00:00', '23:00:00'), adjustment], [night])).toMatchObject([{
    workingDate: '2026-12-31', workedMinutes: 352, earlyMinutes: 3, corrected: true, state: 'complete',
  }])
})

test('provisional, open and missing work never produce final totals', () => {
  const empty = { workedMinutes: null, lateMinutes: null, earlyMinutes: null, gapsUs: null, workedUs: null }
  expect(project([], [shift], point('08:00:00').at)[0]).toMatchObject({ ...empty, state: 'upcoming' })
  expect(project([visit('09:00:00', '10:00:00')], [shift], point('12:00:00').at)[0])
    .toMatchObject({ ...empty, state: 'in_progress' })
  expect(project([visit('09:00:00')])[0]).toMatchObject({ ...empty, state: 'incomplete', lastOut: null })
  expect(project([], [shift], shift.end.at)[0]).toMatchObject({ ...empty, state: 'missing' })
  expect(project([visit('09:00:00', '10:00:00')], [])[0]).toMatchObject({
    state: 'without_shift', workedMinutes: 60, occurrenceId: null, lateMinutes: null, earlyMinutes: null,
  })
})

test('ambiguous, zero and disjoint evidence stays separate and marks relevant shifts for review', () => {
  const next = { ...shift, id: 'next', start: night.end, end: point('14:00:00', '2027-01-01') }
  const rows = project([visit('23:00:00', '06:00:00.000001', '2027-01-01')], [night, next])
  expect(rows.filter(r => r.occurrenceId).map(r => r.state)).toEqual(['review', 'review'])
  expect(rows.flatMap(r => r.visits)).toHaveLength(1)
  expect(rows.every(r => r.workedUs === null)).toBe(true)
  expect(project([visit('23:00:00', '06:00:00', '2027-01-01')], [night, next]).map(r => r.state))
    .toEqual(['complete', 'missing'])
  expect(project([visit('10:00:00', '10:00:00')]).map(r => r.state)).toEqual(['review', 'review'])
  expect(project([visit('17:00:00', '18:00:00')]).map(r => r.state).sort()).toEqual(['review', 'without_shift'])
  expect(project([visit('09:00:00', '10:00:00', '2027-01-02')])[0].state).toBe('review')
})

test('cancelled identities do not absorb work or contribute to totals', () => {
  const rows = project([visit('09:00:00', '10:00:00')], [{ ...shift, cancelledAt: point('07:00:00').at }])
  expect(rows).toContainEqual(expect.objectContaining({ occurrenceId: 'day', state: 'cancelled', visits: [] }))
  expect(rows).toContainEqual(expect.objectContaining({ state: 'without_shift', workedMinutes: 60 }))
})

test('an open interval spanning two shifts is incomplete on both without duplicating its minutes', () => {
  const next = { ...shift, id: 'next', start: night.end, end: point('14:00:00', '2027-01-01') }
  const rows = project([visit('23:00:00')], [night, next])
  expect(rows.filter(row => row.occurrenceId).map(row => row.state)).toEqual(['incomplete', 'incomplete'])
  expect(rows.flatMap(row => row.visits)).toHaveLength(1)
  expect(rows.every(row => row.workedUs === null && row.lastOut === null)).toBe(true)
})
