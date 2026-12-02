/** @jest-environment node */
// Regression tests for AC10: pending-company business codes use the company rules (2026-12-02).
import {
  createCompanySchema,
  createPendingCompanySchema,
} from '@/lib/validation/schemas/account'

const VALID_TIER_ID = '11111111-1111-4111-8111-111111111111'

function validCompanyPayload(slug: string) {
  return {
    name: 'Test Shop',
    slug,
    businessType: 'retail',
    country: 'KW',
    dateFormat: 'YYYY-MM-DD',
    timeFormat: 'HH:mm',
  }
}

function validPendingCompanyPayload(slug: string) {
  return {
    ...validCompanyPayload(slug),
    tierId: VALID_TIER_ID,
  }
}

const schemas = [
  {
    name: 'createCompanySchema',
    schema: createCompanySchema,
    buildPayload: validCompanyPayload,
  },
  {
    name: 'createPendingCompanySchema',
    schema: createPendingCompanySchema,
    buildPayload: validPendingCompanyPayload,
  },
] as const

const acceptedCases: Array<[string, string]> = [
  ['3-char lowercase slug (abc)', 'abc'],
  ['lowercase hyphenated slug (my-shop)', 'my-shop'],
  ['alphanumeric slug (shop2026)', 'shop2026'],
  ['25-char slug at max length', 'a'.repeat(25)],
]

const rejectedCases: Array<[string, string]> = [
  ['2-char slug below min length (ab)', 'ab'],
  ['26-char slug above max length', 'a'.repeat(26)],
  ['leading hyphen (-shop)', '-shop'],
  ['trailing hyphen (shop-)', 'shop-'],
  ['uppercase letters (My-Shop)', 'My-Shop'],
  ['underscore (my_shop)', 'my_shop'],
  ['space (my shop)', 'my shop'],
]

describe.each(schemas)('AC10: $name business code validation', ({ schema, buildPayload }) => {
  it.each(acceptedCases)('accepts %s', (_label, slug) => {
    const result = schema.safeParse(buildPayload(slug))
    expect(result.success).toBe(true)
  })

  it.each(rejectedCases)('rejects %s', (_label, slug) => {
    const result = schema.safeParse(buildPayload(slug))
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.path)).toContainEqual(['slug'])
    }
  })
})
