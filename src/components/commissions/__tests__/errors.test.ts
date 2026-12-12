import arMessages from '../../../../messages/ar/commissions.json'
import enMessages from '../../../../messages/en/commissions.json'
import {
  COMMISSION_ERROR_KEYS,
  COMMISSION_REASON_KEYS,
  commissionErrorKey,
} from '@/components/commissions/errors'

function lookupMessage(messages: Record<string, unknown>, key: string): string {
  const parts = key.split('.')
  let current: unknown = messages
  for (const part of parts) {
    current = (current as Record<string, unknown> | undefined)?.[part]
  }
  if (typeof current !== 'string') {
    throw new Error(`Missing translation for commissions.${key}`)
  }
  return current
}

const RAW_CODE_PATTERN =
  /\b(COMMISSION_[A-Z0-9_]+|COMPANY_SCOPE_REQUIRED|BRANCH_OUT_OF_SCOPE|INVALID_PLAN|INVALID_COMBINATION|INVALID_CALC|INVALID_THRESHOLD|MIXED_THRESHOLDS|STEPS_NOT_ASCENDING|NO_STEPS|SALARY_MULTIPLE_UNSUPPORTED|PACKAGE_SALE_DISABLED|UNKNOWN_[A-Z0-9_]*)\b/

describe('commissions errors mapping and translations', () => {
  it('maps every COMMISSION_* and scope code to non-empty EN and AR messages without raw codes', () => {
    const codes = Object.keys(COMMISSION_ERROR_KEYS) as Array<keyof typeof COMMISSION_ERROR_KEYS>
    expect(codes.length).toBeGreaterThan(0)

    for (const code of codes) {
      const key = commissionErrorKey(400, { code })
      expect(key).toBe(COMMISSION_ERROR_KEYS[code])

      const enText = lookupMessage(enMessages, key)
      const arText = lookupMessage(arMessages, key)

      expect(enText.trim().length).toBeGreaterThan(0)
      expect(arText.trim().length).toBeGreaterThan(0)
      expect(enText).not.toMatch(RAW_CODE_PATTERN)
      expect(arText).not.toMatch(RAW_CODE_PATTERN)
      expect(enText).not.toContain(code)
      expect(arText).not.toContain(code)
    }
  })

  it('maps every COMMISSION_PLAN_INVALID reason to EN and AR messages without raw codes', () => {
    const reasons = Object.keys(COMMISSION_REASON_KEYS) as Array<keyof typeof COMMISSION_REASON_KEYS>
    expect(reasons.length).toBeGreaterThan(0)

    for (const reason of reasons) {
      const key = commissionErrorKey(400, { code: 'COMMISSION_PLAN_INVALID', reason })
      expect(key).toBe(COMMISSION_REASON_KEYS[reason])

      const enText = lookupMessage(enMessages, key)
      const arText = lookupMessage(arMessages, key)

      expect(enText.trim().length).toBeGreaterThan(0)
      expect(arText.trim().length).toBeGreaterThan(0)
      expect(enText).not.toMatch(RAW_CODE_PATTERN)
      expect(arText).not.toMatch(RAW_CODE_PATTERN)
      expect(enText).not.toContain(reason)
      expect(arText).not.toContain(reason)
    }
  })

  it('maps the commissionable lines reason to EN and AR messages without raw codes', () => {
    const key = commissionErrorKey(400, {
      code: 'COMMISSION_PLAN_INVALID',
      reason: 'INVALID_COMMISSIONABLE_LINES',
    })
    expect(key).toBe('errors.reason.INVALID_COMMISSIONABLE_LINES')

    const enText = lookupMessage(enMessages, key)
    const arText = lookupMessage(arMessages, key)
    expect(enText.trim().length).toBeGreaterThan(0)
    expect(arText.trim().length).toBeGreaterThan(0)
    expect(enText).not.toContain('INVALID_COMMISSIONABLE_LINES')
    expect(arText).not.toContain('INVALID_COMMISSIONABLE_LINES')
  })

  it('falls back to errors.planInvalid when COMMISSION_PLAN_INVALID has an unknown reason', () => {
    const key = commissionErrorKey(400, {
      code: 'COMMISSION_PLAN_INVALID',
      reason: 'SOME_FUTURE_REASON',
    })
    expect(key).toBe('errors.planInvalid')
    expect(lookupMessage(enMessages, key)).not.toContain('SOME_FUTURE_REASON')
    expect(lookupMessage(arMessages, key)).not.toContain('SOME_FUTURE_REASON')
  })

  it('maps unknown codes to a generic message in both EN and AR without leaking raw codes', () => {
    const unknownCode = 'COMMISSION_MYSTERY_FAILURE'
    const key = commissionErrorKey(422, { code: unknownCode, error: 'raw stack trace' })
    expect(key).toBe('errors.unknown')

    const enText = lookupMessage(enMessages, key)
    const arText = lookupMessage(arMessages, key)

    expect(enText.trim().length).toBeGreaterThan(0)
    expect(arText.trim().length).toBeGreaterThan(0)
    expect(enText).not.toContain(unknownCode)
    expect(arText).not.toContain(unknownCode)
    expect(enText).not.toMatch(RAW_CODE_PATTERN)
    expect(arText).not.toMatch(RAW_CODE_PATTERN)
  })

  it.each([
    [0, 'errors.networkError'],
    [401, 'errors.unauthorized'],
    [403, 'errors.forbidden'],
    [404, 'errors.notFound'],
    [500, 'errors.serverError'],
    [503, 'errors.serverError'],
  ])('maps status %i without a known code to %s in EN and AR', (status, expectedKey) => {
    const key = commissionErrorKey(status, { code: 'UNMAPPED_CODE' })
    expect(key).toBe(expectedKey)
    expect(lookupMessage(enMessages, key).trim().length).toBeGreaterThan(0)
    expect(lookupMessage(arMessages, key).trim().length).toBeGreaterThan(0)
  })
})
