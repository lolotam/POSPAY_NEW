/**
 * The quantity of a line as signed integer thousandths (station 4.5, section 1.6).
 *
 * A quantity is not money, but it is a decimal that has to survive the round trip
 * from the request to the column and back: it is read as decimal text, it is
 * compared, it is accumulated and it decides when a line is exhausted. A float
 * cannot do that: 0.300 - 0.200 is 0.09999999999999998, and the last 0.100 of a
 * line of 0.300 would be refused as more than what is left.
 */

import {
  QUANTITY_MAX_MILLS,
  QUANTITY_SCALE,
  QuantityError,
  isRepresentableQuantity,
  parseQuantityMills,
  quantityMillsToNumber,
  quantityMillsToText,
} from '../quantity-values'

describe('parseQuantityMills', () => {
  it('reads the stored decimal text of a column exactly', () => {
    expect(parseQuantityMills('0.300')).toBe(300)
    expect(parseQuantityMills('1.000')).toBe(1000)
    expect(parseQuantityMills('0.001')).toBe(1)
    expect(parseQuantityMills('-0.200')).toBe(-200)
    expect(parseQuantityMills('12')).toBe(12000)
  })

  it('reads the numeric shape a request carries', () => {
    expect(parseQuantityMills(0.1)).toBe(100)
    expect(parseQuantityMills(0.3)).toBe(300)
    expect(parseQuantityMills(2)).toBe(2000)
  })

  it('accepts trailing zeroes beyond the third decimal', () => {
    expect(parseQuantityMills('0.1000')).toBe(100)
    expect(parseQuantityMills('1.250000')).toBe(1250)
    expect(parseQuantityMills(1.5)).toBe(1500)
  })

  it('refuses a non-zero fourth fractional digit', () => {
    expect(() => parseQuantityMills('0.0001')).toThrow(QuantityError)
    expect(() => parseQuantityMills(0.0001)).toThrow(QuantityError)
    expect(() => parseQuantityMills('1.0005')).toThrow(QuantityError)
    try {
      parseQuantityMills('0.0001')
    } catch (error) {
      expect((error as QuantityError).code).toBe('QUANTITY_SCALE')
    }
  })

  it('refuses a value that is not a finite plain decimal', () => {
    expect(() => parseQuantityMills(Number.NaN)).toThrow(QuantityError)
    expect(() => parseQuantityMills(Number.POSITIVE_INFINITY)).toThrow(QuantityError)
    expect(() => parseQuantityMills('abc')).toThrow(QuantityError)
    expect(() => parseQuantityMills('')).toThrow(QuantityError)
  })

  it('refuses a quantity outside the numeric(12,3) column', () => {
    expect(parseQuantityMills('999999999.999')).toBe(QUANTITY_MAX_MILLS)
    expect(() => parseQuantityMills('1000000000.000')).toThrow(QuantityError)
    try {
      parseQuantityMills('1000000000.000')
    } catch (error) {
      expect((error as QuantityError).code).toBe('QUANTITY_RANGE')
    }
  })
})

describe('quantityMillsToText and quantityMillsToNumber', () => {
  it('writes the thousandths back as the decimal text the column stores', () => {
    expect(quantityMillsToText(300)).toBe('0.300')
    expect(quantityMillsToText(1000)).toBe('1.000')
    expect(quantityMillsToText(-200)).toBe('-0.200')
    expect(quantityMillsToText(1)).toBe('0.001')
    expect(quantityMillsToText(0)).toBe('0.000')
  })

  it('writes the number the request and the row carry', () => {
    expect(quantityMillsToNumber(300)).toBe(0.3)
    expect(quantityMillsToNumber(100)).toBe(0.1)
    expect(quantityMillsToNumber(-250)).toBe(-0.25)
  })

  it('round-trips the thousandths of a line without losing a unit', () => {
    for (const mills of [0, 1, 7, 99, 100, 200, 300, 1000, 123456789]) {
      expect(parseQuantityMills(quantityMillsToText(mills))).toBe(mills)
      expect(parseQuantityMills(quantityMillsToNumber(mills))).toBe(mills)
    }
  })
})

describe('isRepresentableQuantity', () => {
  it('accepts what the column can store and refuses what it cannot', () => {
    expect(isRepresentableQuantity(0.1)).toBe(true)
    expect(isRepresentableQuantity('0.100')).toBe(true)
    expect(isRepresentableQuantity('0.1000')).toBe(true)
    expect(isRepresentableQuantity(0.0001)).toBe(false)
    expect(isRepresentableQuantity('0.0001')).toBe(false)
    expect(isRepresentableQuantity(Number.NaN)).toBe(false)
    expect(isRepresentableQuantity(undefined)).toBe(false)
  })
})

describe('the scale of a quantity', () => {
  it('is one thousand per unit, like the money of the engine', () => {
    expect(QUANTITY_SCALE).toBe(1000)
  })
})
