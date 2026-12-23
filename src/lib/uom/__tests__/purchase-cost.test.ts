import { allocate, basis, weightedCost } from '../cost'

test('purchase values survive conversion and reversal', () => {
  const carton = basis('10.000', 'KWD')
  const part = allocate(carton, '24', [], '1')
  expect(part.total).toBe('0.417')
  const rest = allocate(carton, '24', [{ quantity: '1', value: part }], '23')
  expect(rest.eligibleCost).toBe('9.583')
  expect(allocate(carton, '24', [], '24')).toEqual(carton)
  expect(allocate(basis('6', 'KWD'), '24', [], '12').total).toBe('3.000')
  expect(weightedCost('24', '0.200', [{ quantity: '24', value: basis('6', 'KWD') }])).toBe('0.225')
  expect(weightedCost('0', '0', [{ quantity: '24', value: carton }])).toBe('0.417')
  const incoming = [{ quantity: '2', value: basis('1', 'KWD') }, { quantity: '3', value: basis('3', 'KWD') }]
  expect(weightedCost('-5', '1', incoming)).toBe('0.800')
  expect(weightedCost('-6', '1', incoming.reverse())).toBe('0.800')
  expect(allocate(basis('1', 'SAR'), '2', [], '1').total).toBe('0.500')
})

test('independent inclusive components exhaust exactly', () => {
  const source = basis('1', 'KWD', '0.050', [30, 20].map(n => ({
    taxName: String(n), rate: n / 10, accountId: null, includedInPrice: true, amount: '0.0' + n,
  })))
  const first = allocate(source, '3', [], '1')
  expect(first.netSubtotal).toBe('0.317')
  expect(first.taxComponents.map(t => t.amount)).toEqual(['0.010', '0.007'])
  const last = allocate(source, '3', [{ quantity: '1', value: first }], '2')
  expect(last.netSubtotal).toBe('0.633')
  expect(last.taxComponents.map(t => t.amount)).toEqual(['0.020', '0.013'])
})
