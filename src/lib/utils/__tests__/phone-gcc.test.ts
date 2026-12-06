import { normalizeGccPhone } from '@/lib/utils/phone'
import type { GccCountryCode } from '@/lib/utils/countries'

describe('the GCC phone normalizer', () => {
  describe('valid numbers', () => {
    const VALID_CASES: Array<[string, GccCountryCode, string]> = [
      // Kuwait (+965, 8 digits)
      ['+96550000000', 'KW', '+96550000000'],
      ['96550000000', 'KW', '+96550000000'],
      ['+965 5000 0000', 'KW', '+96550000000'],
      ['+965-5000-0000', 'KW', '+96550000000'],
      ['+965.5000.0000', 'KW', '+96550000000'],
      ['(+965) 5000 0000', 'KW', '+96550000000'],
      ['0096550000000', 'KW', '+96550000000'],
      ['50000000', 'KW', '+96550000000'],
      ['+96522345678', 'KW', '+96522345678'],
      // Saudi Arabia (+966, 9 digits, trunk 0 dropped)
      ['+966512345678', 'SA', '+966512345678'],
      ['966512345678', 'SA', '+966512345678'],
      ['00966512345678', 'SA', '+966512345678'],
      ['0512345678', 'SA', '+966512345678'],
      ['512345678', 'SA', '+966512345678'],
      // United Arab Emirates (+971, 9 digits, trunk 0 dropped)
      ['+971501234567', 'AE', '+971501234567'],
      ['971501234567', 'AE', '+971501234567'],
      ['00971501234567', 'AE', '+971501234567'],
      ['0501234567', 'AE', '+971501234567'],
      ['501234567', 'AE', '+971501234567'],
      // Bahrain (+973, 8 digits)
      ['+97336000000', 'BH', '+97336000000'],
      ['97336000000', 'BH', '+97336000000'],
      ['0097336000000', 'BH', '+97336000000'],
      ['36000000', 'BH', '+97336000000'],
      // Qatar (+974, 8 digits)
      ['+97433123456', 'QA', '+97433123456'],
      ['97433123456', 'QA', '+97433123456'],
      ['0097433123456', 'QA', '+97433123456'],
      ['33123456', 'QA', '+97433123456'],
      // Oman (+968, 8 digits)
      ['+96892123456', 'OM', '+96892123456'],
      ['96892123456', 'OM', '+96892123456'],
      ['0096892123456', 'OM', '+96892123456'],
      ['92123456', 'OM', '+96892123456'],
    ]

    it.each(VALID_CASES)('normalizes %s for %s to %s', (input, country, expected) => {
      expect(normalizeGccPhone(input, country)).toBe(expected)
    })
  })

  describe('invalid numbers', () => {
    const INVALID_CASES: Array<[string, GccCountryCode]> = [
      ['+94771234567', 'KW'],
      ['0771234567', 'KW'],
      ['0094771234567', 'KW'],
      ['+12025550143', 'KW'],
      ['+442071234567', 'KW'],
      ['+96512345', 'KW'],
      ['+965500000000', 'KW'],
      ['96651234567', 'SA'],
      ['+97150123456', 'AE'],
      ['5000000', 'KW'],
      ['500000000', 'KW'],
      ['abcdefghij', 'KW'],
      ['+9655o0000000', 'KW'],
      ['', 'KW'],
      ['   ', 'KW'],
      ['+', 'KW'],
      ['00', 'KW'],
    ]

    it.each(INVALID_CASES)('rejects %s for %s', (input, country) => {
      expect(normalizeGccPhone(input, country)).toBeNull()
    })
  })

  describe('a number with a trunk zero', () => {
    it('drops the trunk zero of Saudi Arabia and the UAE', () => {
      expect(normalizeGccPhone('0512345678', 'SA')).toBe('+966512345678')
      expect(normalizeGccPhone('0501234567', 'AE')).toBe('+971501234567')
    })

    it('keeps the trunk zero out of Kuwait, Bahrain, Qatar and Oman', () => {
      expect(normalizeGccPhone('05000000', 'KW')).toBeNull()
      expect(normalizeGccPhone('05000000', 'BH')).toBeNull()
      expect(normalizeGccPhone('05000000', 'QA')).toBeNull()
      expect(normalizeGccPhone('05000000', 'OM')).toBeNull()
    })
  })

  describe('the default country', () => {
    it('is Kuwait', () => {
      expect(normalizeGccPhone('50000000')).toBe('+96550000000')
      expect(normalizeGccPhone('+971501234567')).toBe('+971501234567')
    })

    it('rejects a number that fits no GCC country', () => {
      expect(normalizeGccPhone('123456789')).toBeNull()
    })
  })
})
