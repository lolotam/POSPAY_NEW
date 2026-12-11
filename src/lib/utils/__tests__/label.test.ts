/** @jest-environment node */

import { labelWithValue } from '@/lib/utils/label'

describe('src/lib/utils/label', () => {
  it('does not add a second colon when the Arabic label already ends with a colon', () => {
    const result = labelWithValue('المنفّذ:', 'أمينة')
    expect(result).toBe('المنفّذ: أمينة')
    expect(result).not.toContain('::')
    expect(result).not.toContain(': :')
  })

  it('does not add a second colon when the label ends with a colon followed by whitespace', () => {
    const result = labelWithValue('المنفّذ: ', 'أمينة')
    expect(result).toBe('المنفّذ:  أمينة')
    expect(result).not.toContain('::')
    expect(result).not.toContain(': :')
  })

  it('adds ": " when the label does not end with a colon', () => {
    expect(labelWithValue('Served by', 'Amina')).toBe('Served by: Amina')
    expect(labelWithValue('Served by', 'Amina (50.00%), Basma (50.00%)')).toBe(
      'Served by: Amina (50.00%), Basma (50.00%)',
    )
  })
})
