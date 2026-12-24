/** @jest-environment node */
import { checkLocation } from '../location'

const now = new Date('2026-12-12T20:05:00Z')
const area = { latitude: 0, longitude: 0, radiusM: 100, version: 3 }
const sample = { latitude: 0, longitude: 0, accuracyM: 50, observedAt: '2026-12-12T23:04:30+03:00' }
const north = (meters: number) => meters / 6371008.8 * 180 / Math.PI

test.each([0, 99, 100, 100.00000001, 100.001, 101])('unrounded centre distance %s m', meters => {
  expect(checkLocation(area, { ...sample, latitude: north(meters) }, now)).toBe(meters <= 100 ? null : 'OUTSIDE_AREA')
})
test('shortest path across the antimeridian and antipodal points', () => {
  expect(checkLocation({ ...area, longitude: 179.9999 }, { ...sample, longitude: -179.9999 }, now)).toBeNull()
  expect(checkLocation(area, { ...sample, longitude: 180 }, now)).toBe('OUTSIDE_AREA')
})
test.each([
  [{ latitude: NaN }, 'LOCATION_INVALID'], [{ latitude: 90.1 }, 'LOCATION_INVALID'],
  [{ longitude: -180.1 }, 'LOCATION_INVALID'], [{ longitude: Infinity }, 'LOCATION_INVALID'],
  [{ accuracyM: 0 }, 'LOCATION_ACCURACY'], [{ accuracyM: 150.001 }, 'LOCATION_ACCURACY'],
  [{ accuracyM: -1 }, 'LOCATION_ACCURACY'], [{ accuracyM: Infinity }, 'LOCATION_INVALID'],
  [{ observedAt: '2026-12-12T20:04:29.999Z' }, 'LOCATION_TIME'],
  [{ observedAt: '2026-12-12T20:05:30.001Z' }, 'LOCATION_TIME'],
  [{ observedAt: '2026-12-12T20:05:00' }, 'LOCATION_INVALID'],
] as const)('rejects %j', (change, code) => {
  expect(checkLocation(area, { ...sample, ...change }, now)).toBe(code)
})
test('reading age tolerates a phone clock up to 30 s ahead and refuses a wider skew', () => {
  // Owner decision 2026-12-16: reading age -30 to +30 seconds around the server clock.
  expect(checkLocation(area, { ...sample, observedAt: '2026-12-12T20:05:29.000Z' }, now)).toBeNull()
  expect(checkLocation(area, { ...sample, observedAt: '2026-12-12T20:04:31.000Z' }, now)).toBeNull()
  expect(checkLocation(area, { ...sample, observedAt: '2026-12-12T20:05:31.000Z' }, now)).toBe('LOCATION_TIME')
  expect(checkLocation(area, { ...sample, observedAt: '2026-12-12T20:04:29.000Z' }, now)).toBe('LOCATION_TIME')
})
test('no fallback for missing reading, missing area or invalid configuration', () => {
  expect(checkLocation(area, undefined, now)).toBe('LOCATION_REQUIRED')
  expect(checkLocation(undefined, sample, now)).toBe('AREA_UNSET')
  for (const change of [{ radiusM: 0 }, { radiusM: NaN }, { latitude: 91 }, { version: 0 }]) {
    expect(checkLocation({ ...area, ...change }, sample, now)).toBe('AREA_UNSET')
  }
})
test('accepts 50 < accuracyM <= 150 only when distance + accuracyM <= radiusM (owner decision 2026-12-24)', () => {
  const wideArea = { latitude: 0, longitude: 0, radiusM: 500, version: 3 }
  expect(checkLocation(wideArea, { ...sample, latitude: north(20), accuracyM: 150 }, now)).toBeNull()
  expect(checkLocation(wideArea, { ...sample, latitude: north(349.999), accuracyM: 150 }, now)).toBeNull()
  expect(checkLocation(wideArea, { ...sample, latitude: north(350.001), accuracyM: 150 }, now)).toBe('LOCATION_ACCURACY')
  expect(checkLocation(wideArea, { ...sample, latitude: north(501), accuracyM: 120 }, now)).toBe('OUTSIDE_AREA')
  expect(checkLocation(area, { ...sample, accuracyM: 100 }, now)).toBeNull()
  expect(checkLocation(area, { ...sample, accuracyM: 100.001 }, now)).toBe('LOCATION_ACCURACY')
  expect(checkLocation(area, { ...sample, latitude: north(39.999), accuracyM: 60 }, now)).toBeNull()
  expect(checkLocation(area, { ...sample, latitude: north(60), accuracyM: 50.001 }, now)).toBe('LOCATION_ACCURACY')
})
