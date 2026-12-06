import { businessTypeSchema, businessTypeValues } from '../common'

describe('business type schema', () => {
  it('accepts every supported business type', () => {
    for (const value of businessTypeValues) {
      expect(businessTypeSchema.safeParse(value).success).toBe(true)
    }
  })

  it('accepts the salon business type', () => {
    expect(businessTypeSchema.safeParse('salon').success).toBe(true)
  })

  it('rejects a business type that is not supported', () => {
    expect(businessTypeSchema.safeParse('laundry').success).toBe(false)
  })
})
