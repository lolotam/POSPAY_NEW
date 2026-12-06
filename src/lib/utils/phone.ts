import type { GccCountryCode } from './countries'

/**
 * The GCC phone numbers.
 *
 * Every number the product sends by SMS belongs to one of the six GCC
 * countries (owner decision, 2026-12-06), and Kuwait is the default. This
 * module is the single place that decides whether a number is a GCC number
 * and what its international form looks like; the SMS providers call it before
 * they send anything, so a number that is not a GCC number is never sent.
 *
 * The module is pure: it reads no environment, touches no database and calls
 * no network.
 */

/** The calling code and the national number length of one GCC country. */
export interface GccPhoneFormat {
  /** The country calling code, without the plus. */
  readonly callingCode: string
  /** The length of the national number, without the country code. */
  readonly nationalLength: number
  /** Whether the country writes a trunk zero in front of the national number. */
  readonly hasTrunkZero: boolean
}

/** The phone plan of every GCC country. */
export const GCC_PHONE_FORMATS: Record<GccCountryCode, GccPhoneFormat> = {
  KW: { callingCode: '965', nationalLength: 8, hasTrunkZero: false },
  SA: { callingCode: '966', nationalLength: 9, hasTrunkZero: true },
  AE: { callingCode: '971', nationalLength: 9, hasTrunkZero: true },
  BH: { callingCode: '973', nationalLength: 8, hasTrunkZero: false },
  QA: { callingCode: '974', nationalLength: 8, hasTrunkZero: false },
  OM: { callingCode: '968', nationalLength: 8, hasTrunkZero: false },
}

/** The country a number without a country code belongs to. */
export const DEFAULT_GCC_PHONE_COUNTRY: GccCountryCode = 'KW'

/** The separators a caller may write inside a phone number. */
const SEPARATORS = /[\s\-().]/g

/** A number made of digits only. */
const DIGITS_ONLY = /^\d+$/

/**
 * Normalize a phone number to the international form of a GCC country.
 *
 * The number may be written with spaces, dashes, dots or parentheses, with a
 * leading `+`, with a leading `00` instead of the `+`, or in the international
 * form without the `+`. A number that carries no country code belongs to the
 * default country, which is Kuwait.
 *
 * @param raw The number as it was written.
 * @param defaultCountry The country of a number that carries no country code.
 * @returns The number in E.164 form, for example `+96550000000`, or null when
 *   the number is not a number of one of the six GCC countries.
 */
export function normalizeGccPhone(
  raw: string,
  defaultCountry: GccCountryCode = DEFAULT_GCC_PHONE_COUNTRY
): string | null {
  if (typeof raw !== 'string') return null

  // The separators carry no meaning, so they go away before anything else.
  const stripped = raw.trim().replace(SEPARATORS, '')
  if (!stripped) return null

  // `00` is the international prefix written out.
  const candidate = stripped.startsWith('00') ? '+' + stripped.slice(2) : stripped

  if (candidate.startsWith('+')) {
    const rest = candidate.slice(1)
    if (!DIGITS_ONLY.test(rest)) return null
    return internationalNumber(rest)
  }

  if (!DIGITS_ONLY.test(candidate)) return null

  return internationalNumber(candidate) ?? localNumber(candidate, defaultCountry)
}

/**
 * Normalize a phone number to the digits of a GCC number, without the plus.
 *
 * The gateways that take a bare recipient number want this form.
 *
 * @param raw The number as it was written.
 * @param defaultCountry The country of a number that carries no country code.
 * @returns The digits of the number, for example `96550000000`, or null when
 *   the number is not a number of one of the six GCC countries.
 */
export function normalizeGccPhoneDigits(
  raw: string,
  defaultCountry: GccCountryCode = DEFAULT_GCC_PHONE_COUNTRY
): string | null {
  const normalized = normalizeGccPhone(raw, defaultCountry)
  return normalized ? normalized.slice(1) : null
}

/**
 * The international form of a number that already carries a country code.
 *
 * @param digits The digits of the number, without the plus.
 * @returns The number in E.164 form, or null when the country code is not a
 *   GCC one or the national number has the wrong length.
 */
function internationalNumber(digits: string): string | null {
  for (const format of Object.values(GCC_PHONE_FORMATS)) {
    if (!digits.startsWith(format.callingCode)) continue

    const national = digits.slice(format.callingCode.length)
    if (national.length !== format.nationalLength) continue
    if (national.startsWith('0')) continue

    return '+' + digits
  }

  return null
}

/**
 * The international form of a number that carries no country code.
 *
 * @param digits The digits of the number.
 * @param country The country the number belongs to.
 * @returns The number in E.164 form, or null when the number has the wrong
 *   length for that country.
 */
function localNumber(digits: string, country: GccCountryCode): string | null {
  const format = GCC_PHONE_FORMATS[country]
  if (!format) return null

  // Saudi Arabia and the UAE write a trunk zero in front of the national
  // number; the other four countries do not.
  const national = format.hasTrunkZero && digits.startsWith('0')
    ? digits.slice(1)
    : digits

  if (national.length !== format.nationalLength) return null
  if (national.startsWith('0')) return null

  return '+' + format.callingCode + national
}
