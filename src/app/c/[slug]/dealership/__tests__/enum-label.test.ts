import { enumLabel } from '../_components/dealership-labels'

const keys = { good: 'conditions.good' } as const
const translate = (key: string) => `T(${key})`

describe('enumLabel', () => {
  it('translates a value the map knows', () => {
    expect(enumLabel(translate, keys, 'good')).toBe('T(conditions.good)')
  })

  it('shows a value the map does not know as it is stored', () => {
    // A trade-in conversion writes its own condition values into the inventory column.
    expect(enumLabel(translate, keys, 'excellent')).toBe('excellent')
  })

  it('shows "unknown" only when there is no value', () => {
    expect(enumLabel(translate, keys, null)).toBe('T(shared.unknown)')
  })
})
