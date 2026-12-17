/** @jest-environment node */
import { hasReservedSerialConflict } from '../serial-numbers'

it('recognizes reserved anywhere in the unavailable serial status list', () => {
  const message = (statuses: string) => `Serial numbers not available: A, B (status: ${statuses})`
  expect(hasReservedSerialConflict(message('sold, reserved'))).toBe(true)
  expect(hasReservedSerialConflict(message('reserved, lost'))).toBe(true)
  expect(hasReservedSerialConflict(message('sold, lost'))).toBe(false)
  expect(hasReservedSerialConflict('Serial numbers not available: reserved (status: sold)')).toBe(false)
})
