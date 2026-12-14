import { warehousesFromSuggestedNames } from '../StepWarehouses'

describe('warehousesFromSuggestedNames', () => {
  it('gives two names with the same first letters different codes', () => {
    const rows = warehousesFromSuggestedNames(['المستودع الرئيسي', 'المستودع الفرعي', 'Store'])
    const codes = rows.map(row => row.code)
    expect(new Set(codes.map(code => code.toLowerCase())).size).toBe(3)
    expect(codes[1]).toBe(codes[0] + '-2')
    expect(rows.map(row => row.isDefault)).toEqual([true, false, false])
  })
})
