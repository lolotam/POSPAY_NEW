import {
  assertUniqueSerialIds,
  expectedWholeSerialCount,
  validatePhysicalSerials,
  type PhysicalSerial,
} from '../serials'
import { isUomError } from '../errors'
import {
  assertSerialPhysicalAvailability,
  availableSerialStock,
  computeSerialPhysicalAvailability,
} from '@/lib/inventory/available-serial-stock'

function expectCode(fn: () => unknown, code: string) {
  try { fn(); throw new Error('Expected refusal ' + code) }
  catch (error) {
    expect(isUomError(error)).toBe(true)
    if (isUomError(error)) expect(error.code).toBe(code)
  }
}

const SERIALS: PhysicalSerial[] = [
  { id: 's1', tenantId: 't1', itemId: 'i1', warehouseId: 'w1', status: 'available' },
  { id: 's2', tenantId: 't1', itemId: 'i1', warehouseId: 'w1', status: 'available' },
]

describe('physical serial validation', () => {
  it('requires one serial per whole base unit', () => {
    expect(expectedWholeSerialCount(BigInt(24000))).toBe(24)
    expect(expectedWholeSerialCount(BigInt(0))).toBe(0)
    expectCode(() => expectedWholeSerialCount(BigInt(-1000)), 'UOM_QTY_INVALID')
    expectCode(() => expectedWholeSerialCount(BigInt(1500)), 'UOM_QTY_NOT_DIVISIBLE')
    expectCode(() => expectedWholeSerialCount(BigInt(1)), 'UOM_QTY_NOT_DIVISIBLE')
  })

  it('asserts unique non-blank serial identifiers', () => {
    expect(() => assertUniqueSerialIds([])).not.toThrow()
    expect(() => assertUniqueSerialIds(['s1', 's2'])).not.toThrow()
    expectCode(() => assertUniqueSerialIds(['s1', 's1']), 'UOM_SERIAL_INVALID')
    expectCode(() => assertUniqueSerialIds(['s1', '   ']), 'UOM_SERIAL_INVALID')
    expectCode(() => assertUniqueSerialIds(['s1', 42 as unknown as string]), 'UOM_SERIAL_INVALID')
  })

  it('accepts eligible serials matching count, tenant, item, warehouse and availability', () => {
    expect(validatePhysicalSerials({
      baseMills: BigInt(2000),
      serialIds: ['s1', 's2'],
      serials: SERIALS,
      tenantId: 't1',
      itemId: 'i1',
      warehouseId: 'w1',
    })).toEqual({ count: 2, serialIds: ['s1', 's2'] })
    expect(validatePhysicalSerials({
      baseMills: BigInt(0),
      serialIds: [],
      serials: [],
    })).toEqual({ count: 0, serialIds: [] })
    // A null warehouse scope skips the location comparison.
    expect(validatePhysicalSerials({
      baseMills: BigInt(1000),
      serialIds: ['s1'],
      serials: [{ id: 's1', tenantId: 't1', itemId: 'i1', warehouseId: 'w9', status: 'available' }],
      tenantId: 't1',
      itemId: 'i1',
      warehouseId: null,
    }).count).toBe(1)
  })

  it('refuses count, divisibility, duplicate and ineligible serials', () => {
    expectCode(() => validatePhysicalSerials({
      baseMills: BigInt(2000), serialIds: ['s1'], serials: SERIALS,
    }), 'UOM_SERIAL_COUNT_MISMATCH')
    expectCode(() => validatePhysicalSerials({
      baseMills: BigInt(1500), serialIds: [], serials: [],
    }), 'UOM_QTY_NOT_DIVISIBLE')
    expectCode(() => validatePhysicalSerials({
      baseMills: BigInt(2000), serialIds: ['s1', 's1'], serials: SERIALS,
    }), 'UOM_SERIAL_INVALID')
    expectCode(() => validatePhysicalSerials({
      baseMills: BigInt(2000), serialIds: ['s1', 'missing'], serials: SERIALS,
    }), 'UOM_SERIAL_INVALID')
    expectCode(() => validatePhysicalSerials({
      baseMills: BigInt(1000), serialIds: ['s1'], serials: SERIALS, tenantId: 't2',
    }), 'UOM_SERIAL_INVALID')
    expectCode(() => validatePhysicalSerials({
      baseMills: BigInt(1000), serialIds: ['s1'], serials: SERIALS, itemId: 'i2',
    }), 'UOM_SERIAL_INVALID')
    expectCode(() => validatePhysicalSerials({
      baseMills: BigInt(1000), serialIds: ['s1'], serials: SERIALS, warehouseId: 'w2',
    }), 'UOM_SERIAL_INVALID')
    expectCode(() => validatePhysicalSerials({
      baseMills: BigInt(1000),
      serialIds: ['s1'],
      serials: [{ ...SERIALS[0], status: 'sold' }],
    }), 'UOM_SERIAL_INVALID')
    expect(validatePhysicalSerials({
      baseMills: BigInt(1000),
      serialIds: ['s1'],
      serials: [{ ...SERIALS[0], status: 'sold' }],
      requireAvailable: false,
    }).count).toBe(1)
  })
})

describe('physical serial availability', () => {
  it('keeps thousandth boundaries stable and preserves negative or non-finite results', () => {
    expect(availableSerialStock(1.5, 0.2, 0.1 + 0.1 + 0.1)).toBe(1)
    expect(availableSerialStock(1, 0.5, 0.5)).toBe(0)
    expect(availableSerialStock(1, 0.8, 0.5)).toBe(-0.3)
    expect(Number.isNaN(availableSerialStock(Number.NaN, 0, 0))).toBe(true)
    expect(Number.isNaN(availableSerialStock(1, Number.POSITIVE_INFINITY, 0))).toBe(true)
    expect(Number.isNaN(availableSerialStock(1, 0, Number.NEGATIVE_INFINITY))).toBe(true)
  })

  it('combines reservations once and excludes an own hold without double subtraction', () => {
    const availability = computeSerialPhysicalAvailability({
      itemId: 'item-1', warehouseId: 'warehouse-1', baseUnitCode: 'pcs', baseUnitId: 'unit-1',
      physicalStockMills: BigInt(12000), persistentReservedMills: BigInt(2000),
      dynamicHeldMills: BigInt(3000), ownHoldMills: BigInt(3000), eligibleSerialCount: 12,
    })
    expect(availability).toMatchObject({
      baseUnitCode: 'pcs', baseUnitId: 'unit-1', physicalStock: '12.000',
      effectiveReserved: '2.000', availableQuantity: '10.000', availableWholeSerialUnits: 10,
      availableSerialMills: BigInt(10000),
    })
  })

  it('caps whole units by eligible serials and clamps negative availability', () => {
    const capped = computeSerialPhysicalAvailability({
      itemId: 'item-1', warehouseId: 'warehouse-1', baseUnitCode: 'pcs', physicalStockMills: BigInt(12000),
      persistentReservedMills: BigInt(0), dynamicHeldMills: BigInt(0), eligibleSerialCount: 11,
    })
    expect(capped.availableWholeSerialUnits).toBe(11)
    expect(capped.availableSerialMills).toBe(BigInt(11000))

    const empty = computeSerialPhysicalAvailability({
      itemId: 'item-1', warehouseId: 'warehouse-1', baseUnitCode: 'pcs', physicalStockMills: BigInt(1000),
      persistentReservedMills: BigInt(2000), dynamicHeldMills: BigInt(0),
    })
    expect(empty.availableWholeSerialUnits).toBe(0)
    expect(empty.availableSerialMills).toBe(BigInt(0))
  })

  it.each([-1, 1.5])('rejects invalid eligible serial count %s', (eligibleSerialCount) => {
    expectCode(() => computeSerialPhysicalAvailability({
      itemId: 'item-1', warehouseId: 'warehouse-1', baseUnitCode: 'pcs', physicalStockMills: BigInt(1000),
      persistentReservedMills: BigInt(0), dynamicHeldMills: BigInt(0), eligibleSerialCount,
    }), 'UOM_SERIAL_INVALID')
  })

  it('asserts divisible demand against whole available serial units', () => {
    const availability = computeSerialPhysicalAvailability({
      itemId: 'item-1', warehouseId: 'warehouse-1', baseUnitCode: 'pcs', physicalStockMills: BigInt(12000),
      persistentReservedMills: BigInt(0), dynamicHeldMills: BigInt(0), eligibleSerialCount: 12,
    })
    expect(assertSerialPhysicalAvailability(availability, BigInt(12000))).toBe(12)
    expectCode(() => assertSerialPhysicalAvailability(availability, BigInt(1200)), 'UOM_QTY_NOT_DIVISIBLE')
    expectCode(() => assertSerialPhysicalAvailability(availability, BigInt(-1000)), 'UOM_QTY_INVALID')
    const capped = computeSerialPhysicalAvailability({
      itemId: 'item-1', warehouseId: 'warehouse-1', baseUnitCode: 'pcs', physicalStockMills: BigInt(12000),
      persistentReservedMills: BigInt(0), dynamicHeldMills: BigInt(0), eligibleSerialCount: 11,
    })
    expectCode(() => assertSerialPhysicalAvailability(capped, BigInt(12000)), 'INSUFFICIENT_STOCK')
  })
})
