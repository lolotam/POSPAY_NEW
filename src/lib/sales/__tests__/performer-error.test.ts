/** @jest-environment node */

import { createTranslator } from 'next-intl'
import arPosCheckout from '../../../../messages/ar/posCheckout.json'
import enPosCheckout from '../../../../messages/en/posCheckout.json'
import {
  PERFORMERS_INVALID_CODE,
  describePerformerError,
  type PerformerErrorDescriptor,
} from '@/lib/sales/performer-error'

function formatForLocale(descriptor: PerformerErrorDescriptor, locale: 'ar' | 'en'): string {
  const messages = locale === 'ar' ? arPosCheckout : enPosCheckout
  const t = createTranslator({ locale, messages, namespace: 'performers' })
  const message = t(descriptor.kind)
  if (descriptor.line === undefined) return message
  return `${message} (${t('line', { line: String(descriptor.line) })})`
}

describe('src/lib/sales/performer-error', () => {
  it('returns null for non-objects, other error codes, and unknown reasons', () => {
    expect(describePerformerError(null)).toBeNull()
    expect(describePerformerError(undefined)).toBeNull()
    expect(describePerformerError('PERFORMERS_INVALID')).toBeNull()
    expect(describePerformerError({ code: 'OTHER_ERROR', reason: 'SUM', line: 1 })).toBeNull()
    expect(describePerformerError({ code: PERFORMERS_INVALID_CODE, reason: 'UNKNOWN', line: 1 })).toBeNull()
    expect(describePerformerError({ code: PERFORMERS_INVALID_CODE })).toBeNull()
  })

  it('maps SUM to sharesInvalid in AR and EN, with line number when given, never leaking bps or raw numbers', () => {
    const body = {
      code: PERFORMERS_INVALID_CODE,
      reason: 'SUM',
      line: 2,
      error: 'The shares of the line add up to 5000, not to 10000 bps.',
    }

    const descriptor = describePerformerError(body)
    expect(descriptor).toEqual({ kind: 'sharesInvalid', line: 2 })

    const arText = formatForLocale(descriptor!, 'ar')
    const enText = formatForLocale(descriptor!, 'en')

    expect(arText).toContain('مجموع النسب لازم يكون 100%')
    expect(arText).toContain('السطر 2')
    expect(enText).toContain('Shares must add up to 100%')
    expect(enText).toContain('Line 2')

    for (const text of [arText, enText]) {
      expect(text.toLowerCase()).not.toContain('bps')
      expect(text).not.toContain('5000')
      expect(text).not.toContain('10000')
    }
  })

  it('maps NOT_ALLOWED to the branch message in AR and EN, omitting invalid line numbers', () => {
    const withLine = describePerformerError({
      code: PERFORMERS_INVALID_CODE,
      reason: 'NOT_ALLOWED',
      line: 3,
      error: 'Performer is not allowed in this branch (5000 bps)',
    })
    expect(withLine).toEqual({ kind: 'notAllowed', line: 3 })

    const arWithLine = formatForLocale(withLine!, 'ar')
    const enWithLine = formatForLocale(withLine!, 'en')

    expect(arWithLine).toContain('الموظف غير مسموح له في هذا الفرع')
    expect(arWithLine).toContain('السطر 3')
    expect(enWithLine.toLowerCase()).toContain('branch')
    expect(enWithLine).toContain('Line 3')
    expect(arWithLine.toLowerCase()).not.toContain('bps')
    expect(enWithLine.toLowerCase()).not.toContain('bps')
    expect(arWithLine).not.toContain('5000')
    expect(enWithLine).not.toContain('5000')

    for (const badLine of [undefined, 0, -1, 1.5, '2']) {
      const noLine = describePerformerError({
        code: PERFORMERS_INVALID_CODE,
        reason: 'NOT_ALLOWED',
        line: badLine,
      })
      expect(noLine).toEqual({ kind: 'notAllowed' })
      expect(formatForLocale(noLine!, 'ar')).toBe('الموظف غير مسموح له في هذا الفرع')
      expect(formatForLocale(noLine!, 'en')).toBe('This staff member is not allowed in this branch')
    }
  })

  it('maps DUPLICATE to duplicate without bps or raw numbers', () => {
    const descriptor = describePerformerError({
      code: PERFORMERS_INVALID_CODE,
      reason: 'DUPLICATE',
      error: 'Duplicate performer at 5000 bps',
    })
    expect(descriptor).toEqual({ kind: 'duplicate' })

    const arText = formatForLocale(descriptor!, 'ar')
    const enText = formatForLocale(descriptor!, 'en')
    expect(arText).toBe('نفس الموظف مكرر في هذا السطر')
    expect(enText).toBe('The same staff member is listed twice on this line')
    expect(arText.toLowerCase()).not.toContain('bps')
    expect(enText.toLowerCase()).not.toContain('bps')
    expect(arText).not.toContain('5000')
    expect(enText).not.toContain('5000')
  })
})
