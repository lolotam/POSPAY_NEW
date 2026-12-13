import { composeAccountResetEmail, composeOtpEmail } from '@/lib/email/system-email'
import {
  PROVIDER_FAILURE_TEXT,
  UNKNOWN_FAILURE_TEXT,
  deliveryFailure,
  providerDeliveryFailure,
  rateLimitedDeliveryFailure,
  unknownDeliveryFailure,
} from '@/lib/notifications/delivery'
import { isErrorCode } from '@/lib/errors/catalogue'
import { LEGACY_TEXT_CODES } from '@/lib/errors/resolve'

/**
 * A marker that no public field may carry: it stands for the text of a
 * provider or of an exception that used to leak into the response.
 */
const INTERNAL_MARKER = 'ECONNREFUSED 10.0.0.5:587 connect failed'

describe('the failure of a delivery', () => {
  test('the provider failure of a channel carries the code of the channel and a safe sentence', () => {
    const sms = providerDeliveryFailure('sms')
    const email = providerDeliveryFailure('email')

    expect(sms.issue.code).toBe('SMS_DELIVERY_FAILED')
    expect(email.issue.code).toBe('EMAIL_DELIVERY_FAILED')
    expect(sms.text).toBe('SMS delivery failed')
    expect(email.text).toBe('Email delivery failed')
    expect(sms.text).not.toContain(INTERNAL_MARKER)
  })

  test('a failure of an unknown cause carries the safe fallback', () => {
    const failure = unknownDeliveryFailure()

    expect(failure.issue.code).toBe('DELIVERY_FAILED')
    expect(failure.text).toBe('Message could not be sent')
    expect(failure.text).not.toContain(INTERNAL_MARKER)
  })

  test('a quota failure carries the wait it asks for', () => {
    const failure = rateLimitedDeliveryFailure(30)

    expect(failure.issue.code).toBe('DELIVERY_RATE_LIMITED')
    expect(failure.issue.params).toEqual({ retryAfterSeconds: 30 })
    expect(rateLimitedDeliveryFailure().issue.params).toBeUndefined()
  })

  test('a failure of a known cause keeps the code of the catalogue', () => {
    const failure = deliveryFailure('SMS_DISABLED', 'SMS is disabled')

    expect(failure.issue.code).toBe('SMS_DISABLED')
    expect(failure.text).toBe('SMS is disabled')
  })

  test('every code of a delivery failure is a code of the catalogue', () => {
    const codes = [
      providerDeliveryFailure('sms').issue.code,
      providerDeliveryFailure('email').issue.code,
      unknownDeliveryFailure().issue.code,
      rateLimitedDeliveryFailure().issue.code,
    ]

    for (const code of codes) {
      expect(isErrorCode(code)).toBe(true)
    }
  })

  test('the safe sentences are read by the adapter, so a client shows them in its own language', () => {
    for (const text of [
      PROVIDER_FAILURE_TEXT.sms,
      PROVIDER_FAILURE_TEXT.email,
      UNKNOWN_FAILURE_TEXT,
    ]) {
      expect(LEGACY_TEXT_CODES[text]).toBeDefined()
    }
  })
})

test.each(['en', 'ar'] as const)('preserves a leading-zero OTP in %s email and text', locale => {
  const message = composeOtpEmail({ otp: '001234', locale })
  expect(message.html).toContain('001234')
  expect(message.text).toContain('001234')
  expect(message.text).toMatch(/10 (minutes|دقائق)/)
})

test('the product footer uses the Gregorian year at the Kuwait boundary', () => {
  jest.useFakeTimers({ now: new Date('2024-12-31T22:00:00Z') })
  const hostYear = jest.spyOn(Date.prototype, 'getFullYear').mockReturnValue(2024)
  try {
    expect(composeOtpEmail({ otp: '001234', locale: 'ar' }).html).toContain('2025')
  } finally {
    hostYear.mockRestore()
    jest.useRealTimers()
  }
})

test.each(['en', 'ar'] as const)('keeps the password reset URL and token in %s', locale => {
  const resetUrl = 'https://example.com/reset-password?token=00%2Ba&step=2'
  const message = composeAccountResetEmail({ fullName: 'A & B', resetUrl, locale })
  expect(message.text).toContain(resetUrl)
  expect(message.html).toContain('href="https://example.com/reset-password?token=00%2Ba&amp;step=2"')
})
