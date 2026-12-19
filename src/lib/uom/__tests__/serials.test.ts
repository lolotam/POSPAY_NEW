import {
  assertUniqueSerialIds,
  expectedWholeSerialCount,
  validatePhysicalSerials,
  type PhysicalSerial,
} from '../serials'
import { isUomError } from '../errors'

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
