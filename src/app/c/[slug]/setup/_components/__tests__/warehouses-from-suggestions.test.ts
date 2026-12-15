import { warehousesFromSuggestedNames } from '../StepWarehouses'

describe('warehousesFromSuggestedNames', () => {
  it('gives two names with the same first letters different codes', () => {
    const rows = warehousesFromSuggestedNames(['المستودع الرئيسي', 'المستودع الفرعي', 'Store'])
    const codes = rows.map(row => row.code)
    expect(new Set(codes.map(code => code.toLowerCase())).size).toBe(3)
    expect(codes[1]).toBe(codes[0].slice(0, 8) + '-2')
    // The code field holds 10 characters.
    expect(codes.every(code => code.length <= 10)).toBe(true)
    expect(rows.map(row => row.isDefault)).toEqual([true, false, false])
  })
})
