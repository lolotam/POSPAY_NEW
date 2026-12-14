/**
 * The currencies the product supports and the platform defaults.
 *
 * The product is built for the Gulf: Kuwait and the five other GCC states. A company,
 * account or tenant stores one of these ISO 4217 codes, and the number of decimals a
 * currency uses comes from here (KWD, BHD and OMR use three minor digits, the rest two).
 *
 * The module is framework free on purpose: server routes, client components and tests
 * all import it, so it must not reach for React, Next.js, the database or the network.
 */

/** The GCC currencies the product supports. */
export type CurrencyCode = 'KWD' | 'BHD' | 'OMR' | 'SAR' | 'AED' | 'QAR'

export interface CurrencyInfo {
  code: CurrencyCode
  /** Minor-unit digits of the currency: the three dinars use fils, the rest use hundredths. */
  decimals: 2 | 3
  nameEn: string
  nameAr: string
  symbol: string
}

/**
 * Display-only descriptor for a code outside the supported set. Never accepted for a
 * write; it exists so a screen does not crash on a stray row.
 */
export interface UnknownCurrencyInfo {
  code: string
  decimals: 2
  nameEn: string
  nameAr: string
  symbol: string
  supported: false
}

/** The supported currencies, in display order. */
export const CURRENCIES: readonly CurrencyInfo[] = [
  { code: 'KWD', decimals: 3, nameEn: 'Kuwaiti Dinar', nameAr: 'دينار كويتي', symbol: 'د.ك' },
  { code: 'BHD', decimals: 3, nameEn: 'Bahraini Dinar', nameAr: 'دينار بحريني', symbol: '.د.ب' },
  { code: 'OMR', decimals: 3, nameEn: 'Omani Rial', nameAr: 'ريال عماني', symbol: 'ر.ع.' },
  { code: 'SAR', decimals: 2, nameEn: 'Saudi Riyal', nameAr: 'ريال سعودي', symbol: '﷼' },
  { code: 'AED', decimals: 2, nameEn: 'UAE Dirham', nameAr: 'درهم إماراتي', symbol: 'د.إ' },
  { code: 'QAR', decimals: 2, nameEn: 'Qatari Riyal', nameAr: 'ريال قطري', symbol: 'ر.ق' },
]

/** The supported currency codes, in the same order as {@link CURRENCIES}. */
export const SUPPORTED_CURRENCY_CODES = ['KWD', 'BHD', 'OMR', 'SAR', 'AED', 'QAR'] as const satisfies readonly CurrencyCode[]

/** The currency a company gets when nothing else is known (owner decision 1). */
export const DEFAULT_CURRENCY_CODE: string = 'KWD'

/** The time zone a company gets when nothing else is known (owner decision 1.3). */
export const DEFAULT_TIMEZONE: string = 'Asia/Kuwait'

/**
 * The currency the platform itself bills in: subscription prices, wallet balances,
 * deposits, credit transactions and reservations.
 *
 * It is deliberately independent of a company's display currency (owner decision 1.4):
 * a company may display KWD while its wallet is denominated in this currency, so the
 * wallet label must never follow a display preference. It is KWD for every account
 * (D6-1, owner decision 2026-12-05); it was LKR before migration 0134.
 */
export const PLATFORM_BILLING_CURRENCY: string = 'KWD'

/** Whether the code is one of the supported currencies. Exact, case-sensitive match. */
export function isSupportedCurrency(code: string): code is CurrencyCode {
  return (SUPPORTED_CURRENCY_CODES as readonly string[]).includes(code)
}

/**
 * The descriptor of a currency code. A supported code returns its {@link CurrencyInfo};
 * any other code returns an {@link UnknownCurrencyInfo} with two decimals and the code
 * itself as name and symbol. It never throws, so a screen does not crash on stray data;
 * write paths use {@link isSupportedCurrency} instead.
 */
export function getCurrencyInfo(code: string): CurrencyInfo | UnknownCurrencyInfo {
  const known = CURRENCIES.find((currency) => currency.code === code)
  if (known) return known

  return {
    code,
    decimals: 2,
    nameEn: code,
    nameAr: code,
    symbol: code,
    supported: false,
  }
}

/**
 * The number of decimal places the currency's minor unit uses: three for KWD, BHD and
 * OMR, two for every other code.
 */
export function currencyDecimals(code: string): 2 | 3 {
  return getCurrencyInfo(code).decimals
}

/** The Arabic display symbol, or the currency code for other languages. */
export function getCurrencySymbol(code: string, locale = 'ar'): string {
  return /^ar(?:-|$)/i.test(locale) ? getCurrencyInfo(code).symbol : code
}
