import {
  MONEY_STORAGE_SCALE,
  MoneyRangeError,
  absMoney,
  addMoney,
  allocate,
  allocateInclusiveTaxes,
  compareMoney,
  compareMoneyExact,
  extractInclusiveTax,
  fromMinor,
  isZeroMoney,
  mulDivMoney,
  mulMoney,
  normalizeMoneyScale,
  percentOf,
  roundMoney,
  subMoney,
  sumMoney,
  toDbAmount,
  toMinor,
} from '../money'

describe('the contract examples', () => {
  it.each([
    { call: 'roundMoney(1.2345, KWD)', actual: roundMoney(1.2345, 'KWD'), expected: '1.235' },
    { call: 'roundMoney(1.2345, SAR)', actual: roundMoney(1.2345, 'SAR'), expected: '1.23' },
    { call: "roundMoney('1.235', SAR)", actual: roundMoney('1.235', 'SAR'), expected: '1.24' },
    { call: "mulMoney('1.235', 3, KWD)", actual: mulMoney('1.235', 3, 'KWD'), expected: '3.705' },
    { call: "percentOf('3.705', 5, KWD)", actual: percentOf('3.705', 5, 'KWD'), expected: '0.185' },
    {
      call: "sumMoney(['0.005','1.235','10.999'], KWD)",
      actual: sumMoney(['0.005', '1.235', '10.999'], 'KWD'),
      expected: '12.239',
    },
    { call: 'addMoney(0.1, 0.2, KWD)', actual: addMoney(0.1, 0.2, 'KWD'), expected: '0.300' },
    {
      call: "extractInclusiveTax('10.999', 5, KWD)",
      actual: extractInclusiveTax('10.999', 5, 'KWD'),
      expected: { net: '10.475', tax: '0.524' },
    },
    {
      call: "allocate('1.000', [1,1,1], KWD)",
      actual: allocate('1.000', [1, 1, 1], 'KWD'),
      expected: ['0.334', '0.333', '0.333'],
    },
    { call: 'percentOf(500, 5, KWD)', actual: percentOf(500, 5, 'KWD'), expected: '25.000' },
    { call: "mulMoney('0.0125', 3, KWD)", actual: mulMoney('0.0125', 3, 'KWD'), expected: '0.038' },
    {
      call: "mulDivMoney('100.000', 1, 3, KWD)",
      actual: mulDivMoney('100.000', 1, 3, 'KWD'),
      expected: '33.333',
    },
    {
      call: "allocateInclusiveTaxes('0.011', [5,5], KWD)",
      actual: allocateInclusiveTaxes('0.011', [5, 5], 'KWD'),
      expected: { net: '0.010', taxes: ['0.001', '0.000'] },
    },
    { call: "toMinor('12.500', KWD)", actual: toMinor('12.500', 'KWD'), expected: BigInt(12500) },
  ])('$call is $expected', ({ actual, expected }) => {
    expect(actual).toEqual(expected)
  })
})

describe('roundMoney', () => {
  it('rounds half away from zero, on the absolute value', () => {
    expect(roundMoney('0.0005', 'KWD')).toBe('0.001')
    expect(roundMoney('-0.0005', 'KWD')).toBe('-0.001')
    expect(roundMoney('0.0015', 'KWD')).toBe('0.002')
    expect(roundMoney('-0.0015', 'KWD')).toBe('-0.002')
  })

  it('never keeps a minus sign on a value that rounds to zero', () => {
    expect(roundMoney('0.0004', 'KWD')).toBe('0.000')
    expect(roundMoney('-0.0004', 'KWD')).toBe('0.000')
    expect(roundMoney('-0', 'KWD')).toBe('0.000')
  })

  it('returns a string with exactly the currency decimals', () => {
    expect(roundMoney('12', 'KWD')).toBe('12.000')
    expect(roundMoney('12', 'SAR')).toBe('12.00')
    expect(roundMoney('12.5', 'BHD')).toBe('12.500')
    expect(roundMoney('12.5', 'OMR')).toBe('12.500')
    expect(roundMoney('12.5', 'AED')).toBe('12.50')
    expect(roundMoney('12.5', 'QAR')).toBe('12.50')
  })

  it('reads a currency it does not know as a two-decimal one', () => {
    expect(roundMoney('1.235', 'LKR')).toBe('1.24')
  })

  it('refuses an input that is not a number', () => {
    expect(() => roundMoney('abc', 'KWD')).toThrow(TypeError)
    expect(() => roundMoney('', 'KWD')).toThrow(TypeError)
    expect(() => roundMoney(Number.NaN, 'KWD')).toThrow(TypeError)
    expect(() => roundMoney(Number.POSITIVE_INFINITY, 'KWD')).toThrow(TypeError)
    expect(() => roundMoney(Number.NEGATIVE_INFINITY, 'KWD')).toThrow(TypeError)
  })

  it('refuses a number that carries more than fifteen significant digits', () => {
    expect(() => roundMoney(9999999999999.999, 'KWD')).toThrow(TypeError)
  })

  it('accepts the same value as a string, where it is exact', () => {
    expect(roundMoney('9999999999999.999', 'KWD')).toBe('9999999999999.999')
  })

  it('refuses a number that went through float arithmetic', () => {
    expect(() => roundMoney(0.1 + 0.2, 'KWD')).toThrow(TypeError)
  })

  it('refuses an exponent form written as text', () => {
    expect(() => roundMoney('1e5', 'KWD')).toThrow(TypeError)
    expect(() => roundMoney('1E-5', 'KWD')).toThrow(TypeError)
  })

  it('reads a number in exponent form through its shortest text', () => {
    expect(roundMoney(1e-7, 'KWD')).toBe('0.000')
    expect(() => roundMoney(1e21, 'KWD')).toThrow(TypeError)
  })
})

describe('the addition and subtraction of money', () => {
  it('adds exactly, without the float trap', () => {
    expect(addMoney(0.1, 0.2, 'KWD')).toBe('0.300')
    expect(addMoney('0.005', '0.005', 'KWD')).toBe('0.010')
  })

  it('subtracts exactly', () => {
    expect(subMoney('12.239', '0.005', 'KWD')).toBe('12.234')
    expect(subMoney('1.000', '1.000', 'KWD')).toBe('0.000')
  })

  it('sums a list of values', () => {
    expect(sumMoney([], 'KWD')).toBe('0.000')
    expect(sumMoney(['0.005', '1.235', '10.999'], 'KWD')).toBe('12.239')
    expect(sumMoney(['-1.500', '1.500'], 'KWD')).toBe('0.000')
  })
})

describe('the multiplication of money', () => {
  it('multiplies before it rounds', () => {
    expect(mulMoney('1.235', 3, 'KWD')).toBe('3.705')
    expect(mulMoney('0.0125', 3, 'KWD')).toBe('0.038')
    expect(mulMoney('10.000', 0.125, 'KWD')).toBe('1.250')
    // 3 x 0.005 is 0.015: rounded once at the two decimals of SAR it is 0.02.
    expect(mulMoney('0.005', 3, 'SAR')).toBe('0.02')
  })

  it('takes a percentage', () => {
    expect(percentOf('3.705', 5, 'KWD')).toBe('0.185')
    expect(percentOf(500, 5, 'KWD')).toBe('25.000')
    expect(percentOf('10.000', 15, 'KWD')).toBe('1.500')
    // 10 % of 10.999 is 1.0999, rounded once: 1.100.
    expect(percentOf('10.999', 10, 'KWD')).toBe('1.100')
  })
})

describe('mulDivMoney', () => {
  it('divides in one exact step and rounds once', () => {
    expect(mulDivMoney('100.000', 1, 3, 'KWD')).toBe('33.333')
    expect(mulDivMoney('100.000', 2, 3, 'KWD')).toBe('66.667')
    expect(mulDivMoney('12.500', 3, 3, 'KWD')).toBe('12.500')
  })

  it('pro-rates a payroll component over a ratio that does not end', () => {
    // 10 of 30 working days: one exact step, rounded once.
    expect(mulDivMoney('100.000', 10, 30, 'KWD')).toBe('33.333')
    expect(mulDivMoney('90.000', 10, 30, 'KWD')).toBe('30.000')
  })

  it('gives the last partial return the remainder of the stored line', () => {
    const storedLine = '1.000'
    const sold = 3

    const first = mulDivMoney(storedLine, 1, sold, 'KWD')
    const second = mulDivMoney(storedLine, 1, sold, 'KWD')
    const third = subMoney(storedLine, addMoney(first, second, 'KWD'), 'KWD')

    expect([first, second, third]).toEqual(['0.333', '0.333', '0.334'])
    expect(sumMoney([first, second, third], 'KWD')).toBe(storedLine)
  })

  it('refuses a zero denominator', () => {
    expect(() => mulDivMoney('100.000', 1, 0, 'KWD')).toThrow(RangeError)
  })
})

describe('the inclusive tax of a line', () => {
  it('extracts the tax from a gross amount', () => {
    expect(extractInclusiveTax('10.999', 5, 'KWD')).toEqual({ net: '10.475', tax: '0.524' })
    expect(extractInclusiveTax('11.000', 10, 'KWD')).toEqual({ net: '10.000', tax: '1.000' })
  })

  it('always adds up to the gross', () => {
    const gross = '10.999'
    const { net, tax } = extractInclusiveTax(gross, 5, 'KWD')
    expect(addMoney(net, tax, 'KWD')).toBe(gross)
  })
})

describe('allocateInclusiveTaxes', () => {
  it('shares the tax between the components instead of rounding them apart', () => {
    expect(allocateInclusiveTaxes('0.011', [5, 5], 'KWD')).toEqual({
      net: '0.010',
      taxes: ['0.001', '0.000'],
    })
  })

  it('always adds up to the gross', () => {
    const gross = '100.000'
    const { net, taxes } = allocateInclusiveTaxes(gross, [5, 5, 10], 'KWD')
    const taxTotal = sumMoney(taxes, 'KWD')
    expect(addMoney(net, taxTotal, 'KWD')).toBe(gross)
  })

  it('has no taxes when there is no rate', () => {
    expect(allocateInclusiveTaxes('10.000', [], 'KWD')).toEqual({ net: '10.000', taxes: [] })
  })
})

describe('allocate', () => {
  it('gives the remainder to the first part when the fractions tie', () => {
    expect(allocate('1.000', [1, 1, 1], 'KWD')).toEqual(['0.334', '0.333', '0.333'])
    expect(allocate('0.010', [1, 1, 1], 'KWD')).toEqual(['0.004', '0.003', '0.003'])
  })

  it('splits exactly when the weights divide the total', () => {
    expect(allocate('10.000', [1, 1, 2], 'KWD')).toEqual(['2.500', '2.500', '5.000'])
  })

  it('gives the remainder to the largest fraction', () => {
    expect(allocate('10.000', [1, 1, 3], 'KWD')).toEqual(['2.000', '2.000', '6.000'])
  })

  it('splits equally when every weight is zero', () => {
    expect(allocate('1.000', [0, 0, 0], 'KWD')).toEqual(['0.334', '0.333', '0.333'])
  })

  it('always sums to the total', () => {
    const parts = allocate('10.999', [1, 2, 3, 4], 'KWD')
    expect(sumMoney(parts, 'KWD')).toBe('10.999')
  })

  it('has no parts without weights', () => {
    expect(allocate('1.000', [], 'KWD')).toEqual([])
  })
})

describe('the comparison of money', () => {
  it('compares after rounding both sides', () => {
    expect(compareMoney('1.234', '1.235', 'KWD')).toBe(-1)
    expect(compareMoney('1.235', '1.235', 'KWD')).toBe(0)
    expect(compareMoney('1.236', '1.235', 'KWD')).toBe(1)
    expect(compareMoney('-1.235', '1.235', 'KWD')).toBe(-1)
  })

  it('knows a zero', () => {
    expect(isZeroMoney('0.000', 'KWD')).toBe(true)
    expect(isZeroMoney('-0.000', 'KWD')).toBe(true)
    expect(isZeroMoney('0.001', 'KWD')).toBe(false)
  })
})

describe('the exact comparison of money', () => {
  it('compares without rounding either side', () => {
    expect(compareMoneyExact('20.00', '20.000')).toBe(0)
    expect(compareMoneyExact('19.999', '20.000')).toBe(-1)
    expect(compareMoneyExact('20.004', '20.00')).toBe(1)
    expect(compareMoneyExact('-1.235', '1.235')).toBe(-1)
  })

  it('sees a third decimal that the rounded comparison rounds away', () => {
    expect(compareMoney('19.999', '20.000', 'LKR')).toBe(0)
    expect(compareMoneyExact('19.999', '20.000')).not.toBe(0)
  })

  it('refuses a value that is not a decimal', () => {
    expect(() => compareMoneyExact('abc', '20.00')).toThrow(TypeError)
  })
})

describe('the minor units', () => {
  it('converts a money value to its minor units and back', () => {
    expect(toMinor('12.500', 'KWD')).toBe(BigInt(12500))
    expect(toMinor('12.50', 'SAR')).toBe(BigInt(1250))
    expect(fromMinor(BigInt(12500), 'KWD')).toBe('12.500')
    expect(fromMinor(BigInt(1250), 'SAR')).toBe('12.50')
  })
})

describe('toDbAmount', () => {
  it('writes a value with the storage scale', () => {
    expect(toDbAmount('1.5', 'SAR')).toBe('1.500')
    expect(toDbAmount('1.5', 'SAR', { integerDigits: 11 })).toBe('1.500')
    expect(toDbAmount('12.300', 'KWD', { integerDigits: 11 })).toBe('12.300')
    expect(toDbAmount('0', 'KWD')).toBe('0.000')
  })

  it('keeps a third decimal now that the columns hold three decimals', () => {
    expect(MONEY_STORAGE_SCALE).toBe(3)
    expect(toDbAmount('0.005', 'KWD', { integerDigits: 11 })).toBe('0.005')
    expect(toDbAmount('1.235', 'KWD')).toBe('1.235')
    expect(toDbAmount('-0.005', 'KWD')).toBe('-0.005')
  })

  it('refuses a whole part that does not fit the column', () => {
    expect(() => toDbAmount('9999999999999.999', 'KWD', { integerDigits: 11 })).toThrow(MoneyRangeError)
    expect(toDbAmount('9999999999999.900', 'KWD', { integerDigits: 13 })).toBe('9999999999999.900')
  })

  it('rounds a two-decimal currency to its own decimals', () => {
    expect(toDbAmount('1.235', 'SAR', { integerDigits: 11 })).toBe('1.240')
  })
})


describe('the scale of an amount that comes from a provider', () => {
  it('writes the amount at the decimals of the currency without changing its value', () => {
    expect(normalizeMoneyScale('1', 'KWD')).toBe('1.000')
    expect(normalizeMoneyScale('1.0', 'KWD')).toBe('1.000')
    expect(normalizeMoneyScale('50', 'KWD')).toBe('50.000')
    expect(normalizeMoneyScale('12.345', 'KWD')).toBe('12.345')
    expect(normalizeMoneyScale('1.5', 'SAR')).toBe('1.50')
    expect(normalizeMoneyScale('0', 'KWD')).toBe('0.000')
  })

  it('never rounds an amount away: a wrong amount stays a wrong amount', () => {
    expect(normalizeMoneyScale('49.9995', 'KWD')).toBe('49.9995')
    expect(normalizeMoneyScale('50.0001', 'KWD')).toBe('50.0001')
    expect(compareMoneyExact(normalizeMoneyScale('49.9995', 'KWD'), '50.000')).toBe(-1)
  })

  it('drops the trailing zeros a provider adds and keeps the value', () => {
    expect(normalizeMoneyScale('1.2300', 'KWD')).toBe('1.230')
    expect(compareMoneyExact(normalizeMoneyScale('1.2300', 'KWD'), '1.230')).toBe(0)
  })
})

describe('the absolute value of money', () => {
  it('drops the sign and keeps the decimals of the currency', () => {
    expect(absMoney('-1.235', 'KWD')).toBe('1.235')
    expect(absMoney('1.235', 'KWD')).toBe('1.235')
    expect(absMoney('-1.235', 'SAR')).toBe('1.24')
    expect(absMoney('0', 'KWD')).toBe('0.000')
  })
})
