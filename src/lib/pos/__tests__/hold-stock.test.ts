import { recalledHoldAddBack, type RecalledHoldReservation, type RecalledHoldStock } from '../hold-stock'

describe('recalledHoldAddBack (R4)', () => {
  test.each<{
    label: string
    stock: RecalledHoldStock
    hold: RecalledHoldReservation
    expected: number
  }>([
    {
      label: 'same warehouse adds back full hold quantity when stock covers all reservations',
      stock: { currentStock: 10, reservedStock: 6, availableStock: 4 },
      hold: { holdQuantity: 3, holdInSameWarehouse: true, holdActive: true },
      expected: 3,
    },
    {
      label: 'clamped net stock adds back only what the item list actually subtracted',
      stock: { currentStock: 5, reservedStock: 8, availableStock: 0 },
      hold: { holdQuantity: 4, holdInSameWarehouse: true, holdActive: true },
      expected: 1,
    },
    {
      label: 'clamped net stock adds back 0 when other reservations already consume all stock',
      stock: { currentStock: 5, reservedStock: 9, availableStock: 0 },
      hold: { holdQuantity: 3, holdInSameWarehouse: true, holdActive: true },
      expected: 0,
    },
    {
      label: 'different warehouse returns 0 because that hold never reserved stock here',
      stock: { currentStock: 10, reservedStock: 3, availableStock: 7 },
      hold: { holdQuantity: 3, holdInSameWarehouse: false, holdActive: true },
      expected: 0,
    },
    {
      label: 'expired hold returns 0 because it is no longer reserved',
      stock: { currentStock: 10, reservedStock: 0, availableStock: 10 },
      hold: { holdQuantity: 3, holdInSameWarehouse: true, holdActive: false },
      expected: 0,
    },
    {
      label: 'non-positive hold quantity returns 0',
      stock: { currentStock: 10, reservedStock: 3, availableStock: 7 },
      hold: { holdQuantity: 0, holdInSameWarehouse: true, holdActive: true },
      expected: 0,
    },
  ])('$label -> $expected', ({ stock, hold, expected }) => {
    expect(recalledHoldAddBack(stock, hold)).toBe(expected)
  })
})
