/** @jest-environment node */
// Regression tests for AC11: bounded deposit amount, period and date (2026-12-02).
import {
  createPaymentDepositSchema,
  MAX_DEPOSIT_PERIOD_MONTHS,
} from '@/lib/validation/schemas/account'

const VALID_SUBSCRIPTION_ID = '11111111-1111-4111-8111-111111111111'
const MAX_DEPOSIT_AMOUNT = 99_999_999.99

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10)
}

function daysFromNowIsoDate(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

function validPayload(overrides: Record<string, unknown> = {}) {
  return {
    subscriptionId: VALID_SUBSCRIPTION_ID,
    amount: 1000,
    depositDate: todayIsoDate(),
    periodMonths: 1,
    ...overrides,
  }
}

describe('AC11: createPaymentDepositSchema bounded inputs', () => {
  describe('accepted inputs', () => {
    const validCases: Array<[string, Record<string, unknown>]> = [
      ['amount at cap (99,999,999.99)', { amount: MAX_DEPOSIT_AMOUNT }],
      ['minimum positive amount (0.01)', { amount: 0.01 }],
      ['periodMonths at cap (12)', { periodMonths: MAX_DEPOSIT_PERIOD_MONTHS }],
      ['periodMonths 0 (allowed by schema for wallet deposits)', { periodMonths: 0 }],
      ['depositDate today', { depositDate: todayIsoDate() }],
      ['bankReference of 100 chars', { bankReference: 'R'.repeat(100) }],
    ]

    test.each(validCases)('accepts %s', (_label, overrides) => {
      const result = createPaymentDepositSchema.safeParse(validPayload(overrides))
      expect(result.success).toBe(true)
    })
  })

  describe('rejected inputs', () => {
    const invalidCases: Array<[string, Record<string, unknown>, string]> = [
      ['amount above cap (cap + 0.01)', { amount: MAX_DEPOSIT_AMOUNT + 0.01 }, 'amount'],
      ['amount zero', { amount: 0 }, 'amount'],
      ['negative amount', { amount: -10 }, 'amount'],
      ['periodMonths above cap (13)', { periodMonths: MAX_DEPOSIT_PERIOD_MONTHS + 1 }, 'periodMonths'],
      ['negative periodMonths', { periodMonths: -1 }, 'periodMonths'],
      ['non-integer periodMonths', { periodMonths: 1.5 }, 'periodMonths'],
      ['depositDate garbage string', { depositDate: 'not-a-date' }, 'depositDate'],
      ['depositDate 30 days in the future', { depositDate: daysFromNowIsoDate(30) }, 'depositDate'],
      ['bankReference of 101 chars', { bankReference: 'R'.repeat(101) }, 'bankReference'],
    ]

    test.each(invalidCases)('rejects %s on field %s', (_label, overrides, expectedField) => {
      const result = createPaymentDepositSchema.safeParse(validPayload(overrides))
      expect(result.success).toBe(false)
      if (!result.success) {
        const issuePaths = result.error.issues.map((issue) => issue.path.join('.'))
        expect(issuePaths).toContain(expectedField)
      }
    })
  })
})
