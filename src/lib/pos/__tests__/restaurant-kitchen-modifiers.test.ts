/** @jest-environment node */
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
import { sanitizeKitchenModifiers } from '../restaurant-kitchen'

describe('sanitizeKitchenModifiers', () => {
  it('strips price, unitPrice, amount, cost, nested objects, and extra keys while preserving id and name', () => {
    const input = [
      {
        id: 'mod-1',
        name: 'Extra Cheese',
        price: '0.250',
        unitPrice: '0.250',
        amount: '0.250',
        cost: '0.100',
        metadata: { supplierPrice: '0.080', group: { id: 'grp-1' } },
        extra: true,
      },
    ]

    const result = sanitizeKitchenModifiers(input)

    expect(result).toEqual([{ id: 'mod-1', name: 'Extra Cheese' }])
    expect(Object.keys(result[0]).sort()).toEqual(['id', 'name'])
    expect('price' in result[0]).toBe(false)
    expect('unitPrice' in result[0]).toBe(false)
    expect('amount' in result[0]).toBe(false)
    expect('cost' in result[0]).toBe(false)
    expect('metadata' in result[0]).toBe(false)
    expect('extra' in result[0]).toBe(false)
  })

  it('preserves name without an id key when id is omitted or non-string', () => {
    const input = [
      { name: 'Omitted Id', price: '0.500' },
      { id: undefined, name: 'Undefined Id', price: '0.500' },
      { id: null, name: 'Null Id', price: '0.500' },
      { id: 123, name: 'Numeric Id', price: '0.500' },
      { id: true, name: 'Boolean Id', price: '0.500' },
      { id: { nested: 'mod-x' }, name: 'Object Id', price: '0.500' },
      { id: ['mod-y'], name: 'Array Id', price: '0.500' },
    ]

    const result = sanitizeKitchenModifiers(input)

    expect(result).toEqual([
      { name: 'Omitted Id' },
      { name: 'Undefined Id' },
      { name: 'Null Id' },
      { name: 'Numeric Id' },
      { name: 'Boolean Id' },
      { name: 'Object Id' },
      { name: 'Array Id' },
    ])
    for (const entry of result) {
      expect(Object.keys(entry)).toEqual(['name'])
      expect('id' in entry).toBe(false)
    }
  })

  it('returns an empty array for non-array inputs', () => {
    const nonArrays: unknown[] = [
      null,
      undefined,
      'Extra Cheese',
      '',
      0,
      42,
      true,
      false,
      { id: 'mod-1', name: 'Extra Cheese', price: '0.250' },
      () => {},
      Symbol('mod'),
      BigInt(1),
      new Set(['Extra Cheese']),
    ]

    for (const value of nonArrays) {
      expect(sanitizeKitchenModifiers(value)).toEqual([])
    }
  })

  it('skips null, undefined, primitives, entries missing name, and entries with non-string name while preserving empty string name', () => {
    const input: unknown[] = [
      null,
      undefined,
      'Cheese',
      123,
      true,
      false,
      {},
      { id: 'no-name', price: '0.250' },
      { id: 'null-name', name: null, price: '0.250' },
      { id: 'num-name', name: 42, price: '0.250' },
      { id: 'bool-name', name: true, price: '0.250' },
      { id: 'obj-name', name: { en: 'Cheese' }, price: '0.250' },
      { id: 'arr-name', name: ['Cheese'], price: '0.250' },
      { id: 'valid-1', name: 'Jalapenos', price: '0.150' },
      { id: 'empty-name', name: '', price: '0.250' },
    ]

    const result = sanitizeKitchenModifiers(input)
    expect(result).toEqual([
      { id: 'valid-1', name: 'Jalapenos' },
      { id: 'empty-name', name: '' },
    ])
    expect('price' in result[1]).toBe(false)
  })

  it('returns fresh plain objects with allow-listed own keys, ignores __proto__ payloads, and never mutates input', () => {
    const protoPayload = JSON.parse(
      '{"id":"m1","name":"Cheese","price":"0.250","__proto__":{"polluted":true}}',
    ) as Record<string, unknown>
    const frozenItem = Object.freeze({ id: 'm2', name: 'Olives', price: '0.300', nested: { a: 1 } })
    const input = Object.freeze([protoPayload, frozenItem])
    const snapshot = JSON.stringify(input)

    const result = sanitizeKitchenModifiers(input)

    expect(result).toEqual([
      { id: 'm1', name: 'Cheese' },
      { id: 'm2', name: 'Olives' },
    ])
    expect(result).not.toBe(input)
    expect(result[0]).not.toBe(protoPayload)
    expect(result[1]).not.toBe(frozenItem)
    expect(Object.getOwnPropertyNames(result[0]).sort()).toEqual(['id', 'name'])
    expect(Object.getOwnPropertyNames(result[1]).sort()).toEqual(['id', 'name'])
    expect(Object.getPrototypeOf(result[0])).toBe(Object.prototype)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect(Object.prototype.hasOwnProperty.call(result[0], 'polluted')).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(result[0], '__proto__')).toBe(false)
    expect(JSON.stringify(input)).toBe(snapshot)
  })
})
