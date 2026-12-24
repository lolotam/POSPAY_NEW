import { posDailySummarySchema } from '../pos'

describe('posDailySummarySchema date validation', () => {
  it('accepts valid calendar dates including leap days', () => {
    expect(posDailySummarySchema.safeParse({ date: '2026-12-14' }).success).toBe(true)
    expect(posDailySummarySchema.safeParse({ date: '2024-02-29' }).success).toBe(true)
  })

  it('rejects impossible calendar dates and invalid formats', () => {
    for (const date of ['2026-13-01', '2026-00-15', '2026-02-30', '2026-02-29', 'yesterday']) {
      expect(posDailySummarySchema.safeParse({ date }).success).toBe(false)
    }
  })
})
