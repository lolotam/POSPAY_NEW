import { availableSerialStock } from '../available-serial-stock'

it.each([0.3, 0.1 + 0.1 + 0.1])('keeps a whole unit after subtracting application reservations of %s', reserved => {
  expect(availableSerialStock(1.5, 0.2, reserved)).toBe(1)
})
