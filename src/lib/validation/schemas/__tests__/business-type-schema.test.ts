import { businessTypeSchema, businessTypeValues } from '../common'
import { businessTypeEnum } from '@/lib/db/schema'
import { BUSINESS_TYPE_VALUES } from '@/lib/constants/business-types'

/** Every business type the product supports, spelled out. */
const SUPPORTED_TYPES = [
  'retail',
  'restaurant',
  'supermarket',
  'auto_service',
  'dealership',
  'salon',
] as const

describe('business type schema', () => {
  it.each(SUPPORTED_TYPES)('accepts the %s business type', (value) => {
    expect(businessTypeSchema.safeParse(value).success).toBe(true)
  })

  it('rejects a business type that is not supported', () => {
    expect(businessTypeSchema.safeParse('laundry').success).toBe(false)
  })

  it('lists exactly the supported business types', () => {
    expect([...businessTypeValues].sort()).toEqual([...SUPPORTED_TYPES].sort())
  })

  it('matches the database enum and the constants list', () => {
    expect(new Set(businessTypeValues)).toEqual(new Set(businessTypeEnum.enumValues))
    expect(new Set(businessTypeValues)).toEqual(new Set(BUSINESS_TYPE_VALUES))
  })
})
