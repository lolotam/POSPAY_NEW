import type { GccCountryCode } from './countries'

/**
 * The GCC phone numbers.
 *
 * Every number the product sends by SMS belongs to one of the six GCC
 * countries (owner decision, 2026-12-06), and Kuwait is the default. SMS goes
 * to mobile numbers only, so a number is accepted only when it fits the mobile
 * plan of its country; a landline or a number with a prefix the country does
 * not give to mobile phones is refused like any other wrong number. This
 * module is the single place that decides whether a number is a GCC mobile
 * number and what its international form looks like; the SMS providers call it
 * before they send anything, so a number that is not a GCC mobile number is
 * never sent.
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
  /** The digits a mobile number of this country starts with. */
  readonly mobilePrefixes: readonly string[]
}

/**
 * The phone plan of every GCC country.
 *
 * The country codes and the national lengths follow ITU-T E.164. The mobile
 * prefixes follow the numbering plan each country regulator publishes:
 * Kuwait (CITRA) gives 5, 6 and 9 to mobile phones; Saudi Arabia (CST) gives
 * 5; the UAE (TDRA) gives 5; Bahrain (CITA) gives 3 and 6; Qatar (CRA) gives
 * 3, 5, 6 and 7; Oman (TRA) gives 7 and 9. The other prefixes of each country
 * belong to fixed lines.
 */
export const GCC_PHONE_FORMATS: Record<GccCountryCode, GccPhoneFormat> = {
  KW: { callingCode: '965', nationalLength: 8, hasTrunkZero: false, mobilePrefixes: ['5', '6', '9'] },
  SA: { callingCode: '966', nationalLength: 9, hasTrunkZero: true, mobilePrefixes: ['5'] },
  AE: { callingCode: '971', nationalLength: 9, hasTrunkZero: true, mobilePrefixes: ['5'] },
  BH: { callingCode: '973', nationalLength: 8, hasTrunkZero: false, mobilePrefixes: ['3', '6'] },
  QA: { callingCode: '974', nationalLength: 8, hasTrunkZero: false, mobilePrefixes: ['3', '5', '6', '7'] },
  OM: { callingCode: '968', nationalLength: 8, hasTrunkZero: false, mobilePrefixes: ['7', '9'] },
}

/** The country a number without a country code belongs to. */
export const DEFAULT_GCC_PHONE_COUNTRY: GccCountryCode = 'KW'

/** The separators a caller may write inside a phone number. */
const SEPARATORS = /[\s\-().]/g

/** A number made of digits only. */
const DIGITS_ONLY = /^\d+$/

/** The Arabic-Indic digits (٠-٩) and the Eastern Arabic-Indic digits (۰-۹). */
const NON_ASCII_DIGITS = /[٠-٩۰-۹]/g

/** The first Arabic-Indic digit and the first Eastern Arabic-Indic digit. */
const ARABIC_INDIC_ZERO = 0x0660
const EASTERN_ARABIC_INDIC_ZERO = 0x06f0

/**
 * Normalize a phone number to the international form of a GCC country.
 *
 * The number may be written with spaces, dashes, dots or parentheses, with a
 * leading `+`, with a leading `00` instead of the `+`, or in the
 * international form without the `+`. The digits may be written as ASCII
 * digits or as Arabic-Indic digits. A number that carries no country code
 * belongs to the default country, which is Kuwait.
 *
 * @param raw The number as it was written.
 * @param defaultCountry The country of a number that carries no country code.
 * @returns The number in E.164 form, for example `+96550000000`, or null when
 *   the number is not a mobile number of one of the six GCC countries.
 */
export function normalizeGccPhone(
  raw: string,
  defaultCountry: GccCountryCode = DEFAULT_GCC_PHONE_COUNTRY
): string | null {
  if (typeof raw !== 'string') return null

  // The separators carry no meaning, so they go away before anything else,
  // and the digits written in Arabic-Indic figures become ASCII digits.
  const stripped = toAsciiDigits(raw.trim()).replace(SEPARATORS, '')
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
 *   the number is not a mobile number of one of the six GCC countries.
 */
export function normalizeGccPhoneDigits(
  raw: string,
  defaultCountry: GccCountryCode = DEFAULT_GCC_PHONE_COUNTRY
): string | null {
  const normalized = normalizeGccPhone(raw, defaultCountry)
  return normalized ? normalized.slice(1) : null
}

/**
 * Write the Arabic-Indic and the Eastern Arabic-Indic digits as ASCII digits.
 *
 * A number written in Arabic figures is still the number it stands for.
 *
 * @param value The text that may hold Arabic-Indic digits.
 * @returns The same text with every Arabic-Indic digit written in ASCII.
 */
function toAsciiDigits(value: string): string {
  return value.replace(NON_ASCII_DIGITS, (digit) => {
    const code = digit.charCodeAt(0)
    const zero = code >= EASTERN_ARABIC_INDIC_ZERO
      ? EASTERN_ARABIC_INDIC_ZERO
      : ARABIC_INDIC_ZERO
    return String(code - zero)
  })
}

/**
 * The international form of a number that already carries a country code.
 *
 * @param digits The digits of the number, without the plus.
 * @returns The number in E.164 form, or null when the country code is not a
 *   GCC one or the national number is not a mobile number of that country.
 */
function internationalNumber(digits: string): string | null {
  for (const format of Object.values(GCC_PHONE_FORMATS)) {
    if (!digits.startsWith(format.callingCode)) continue

    // The country code names the country, so the plan of that country decides.
    const national = digits.slice(format.callingCode.length)
    return isMobileNationalNumber(national, format) ? '+' + digits : null
  }

  return null
}

/**
 * The international form of a number that carries no country code.
 *
 * @param digits The digits of the number.
 * @param country The country the number belongs to.
 * @returns The number in E.164 form, or null when the number is not a mobile
 *   number of that country.
 */
function localNumber(digits: string, country: GccCountryCode): string | null {
  const format = GCC_PHONE_FORMATS[country]
  if (!format) return null

  // Saudi Arabia and the UAE write a trunk zero in front of the national
  // number; the other four countries do not.
  const national = format.hasTrunkZero && digits.startsWith('0')
    ? digits.slice(1)
    : digits

  if (!isMobileNationalNumber(national, format)) return null

  return '+' + format.callingCode + national
}

/**
 * Whether the national number is a mobile number of its country.
 *
 * @param national The national number, without the country code.
 * @param format The phone plan of the country.
 * @returns Whether the number fits the mobile plan of the country.
 */
function isMobileNationalNumber(national: string, format: GccPhoneFormat): boolean {
  if (national.length !== format.nationalLength) return false
  if (national.startsWith('0')) return false

  return format.mobilePrefixes.some((prefix) => national.startsWith(prefix))
}
