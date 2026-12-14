import { allocateDiscount, toMinor } from '@/lib/money'

it.each([
  { currency: 'KWD', lines: ['1', '1', '1'], discount: '0.001', expected: ['0.001', '0.000', '0.000'] },
  { currency: 'KWD', lines: ['1', '3', '2'], discount: '0.005', expected: ['0.001', '0.002', '0.002'] },
  { currency: 'KWD', lines: ['0', '2', '1'], discount: '0.000', expected: ['0.000', '0.000', '0.000'] },
  { currency: 'KWD', lines: ['0', '0'], discount: '0', expected: ['0.000', '0.000'] },
  { currency: 'AED', lines: ['1.12', '0', '0.33'], discount: '1.45', expected: ['1.12', '0.00', '0.33'] },
  { currency: 'AED', lines: ['2', '0', '2'], discount: '0.03', expected: ['0.02', '0.00', '0.01'] },
])('allocates $currency $discount in stable input order over $lines', ({ currency, lines, discount, expected }) => {
  const result = allocateDiscount(lines, discount, currency)
  expect(result).toEqual(expected)
  expect(result.reduce((sum, value) => sum + toMinor(value, currency), BigInt(0)))
    .toBe(toMinor(discount, currency))
})

it.each([['0', '0.001'], ['1', '1.001'], ['1', '-0.001']])('rejects invalid discount on %s', (line, discount) => {
  expect(() => allocateDiscount([line], discount, 'KWD')).toThrow()
})
