/**
 * Station 2.7 (2.7b, T021) — the money of the shared formatting layer.
 *
 * The layer presents a monetary amount at the boundary of the presentation:
 * the canonical decimal text of the document goes in, the grouped text of the
 * language comes out, and nothing in between changes the amount.
 *
 * The assertions of this file are the regressions of the old floating-point
 * presentation paths: an amount that a double cannot carry has to reach the
 * screen with every digit, and the text a screen shows may never travel back
 * into a calculation.
 */
import { createFormatting, type Formatting, type FormattingContext } from '../formatting'
import { sumMoney, subMoney } from '@/lib/money'

/** The context of a screen of the tenant. */
function context(overrides: Partial<FormattingContext> = {}): FormattingContext {
  return {
    locale: 'en',
    channel: 'screen',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '24h',
    timeZone: 'Asia/Kuwait',
    currency: 'KWD',
    referenceTime: new Date('2026-01-02T09:00:00Z'),
    ...overrides,
  }
}

/** The money operation of the formatting layer. */
interface MoneyOperation {
  formatMoney?: (
    value: string | number | null | undefined,
    options?: { currency?: string | null; symbol?: boolean; decimals?: number },
  ) => string
}

/**
 * The money of a context.
 *
 * The operation is looked up at runtime, so a context without a money
 * operation fails the assertion instead of the compilation of the suite.
 */
function formatMoney(
  formatting: Formatting,
  value: string | number | null | undefined,
  options?: { currency?: string | null; symbol?: boolean; decimals?: number },
): string {
  const operation = (formatting as unknown as MoneyOperation).formatMoney
  expect(typeof operation).toBe('function')

  return (operation as NonNullable<MoneyOperation['formatMoney']>).call(formatting, value, options)
}

describe('Station 2.7: the money of the formatting layer', () => {
  it('writes the exact amount of the matrix of the station', () => {
    const formatting = createFormatting(context())

    expect(formatMoney(formatting, '0.000', { symbol: false })).toBe('0.000')
    expect(formatMoney(formatting, '0.001', { symbol: false })).toBe('0.001')
    expect(formatMoney(formatting, '12.500', { symbol: false })).toBe('12.500')
    expect(formatMoney(formatting, '1234.500', { symbol: false })).toBe('1,234.500')
    expect(formatMoney(formatting, '-1234.500', { symbol: false })).toBe('-1,234.500')
    expect(formatMoney(formatting, '99999999999.999', { symbol: false })).toBe('99,999,999,999.999')
  })

  it('writes the wide amount with every digit a double cannot carry', () => {
    const formatting = createFormatting(context())

    // The synthetic fixture of the specification: the numeric(16,3) case.
    expect(formatMoney(formatting, '9999999999999.999', { symbol: false })).toBe(
      '9,999,999,999,999.999',
    )

    // The old floating-point path loses the last digit of the same amount.
    const throughFloat = Number('9999999999999.999').toLocaleString('en-US', {
      minimumFractionDigits: 3,
      maximumFractionDigits: 3,
    })
    expect(throughFloat).toBe('9,999,999,999,999.998')
    expect(formatMoney(formatting, '9999999999999.999', { symbol: false })).not.toBe(throughFloat)
  })

  it('writes the same amount in Arabic and in English', () => {
    const arabic = createFormatting(context({ locale: 'ar' }))
    const english = createFormatting(context({ locale: 'en' }))

    expect(formatMoney(arabic, '1234.500', { symbol: false })).toBe('1,234.500')
    expect(formatMoney(english, '1234.500', { symbol: false })).toBe('1,234.500')
  })

  it('writes the prefix of the currency', () => {
    const formatting = createFormatting(context())

    expect(formatMoney(formatting, '1234.500')).toBe('KWD 1,234.500')
    expect(formatMoney(formatting, '1234.500', { symbol: true })).toBe('KWD 1,234.500')
    const arabic = createFormatting(context({ locale: 'ar' }))
    expect(formatMoney(arabic, '1234.500', { symbol: true })).toBe('د.ك 1,234.500')
    expect(formatMoney(formatting, '1234.500', { symbol: false })).toBe('1,234.500')
  })

  it('uses the currency of the context and the display scale of that currency', () => {
    const kwd = createFormatting(context({ currency: 'KWD' }))
    const sar = createFormatting(context({ currency: 'SAR' }))

    expect(formatMoney(kwd, '1234.500', { symbol: false })).toBe('1,234.500')
    expect(formatMoney(sar, '1234.500', { symbol: false })).toBe('1,234.50')
    expect(formatMoney(kwd, '1234.500', { currency: 'SAR', symbol: false })).toBe('1,234.50')
  })

  it('rounds at the display scale of the currency, half away from zero', () => {
    const formatting = createFormatting(context())

    expect(formatMoney(formatting, '1234.566', { symbol: false })).toBe('1,234.566')
    expect(formatMoney(formatting, '1234.566', { currency: 'SAR', symbol: false })).toBe('1,234.57')
    expect(formatMoney(formatting, '1234.565', { currency: 'SAR', symbol: false })).toBe('1,234.57')
    expect(formatMoney(formatting, '1234.564', { currency: 'SAR', symbol: false })).toBe('1,234.56')
    expect(formatMoney(formatting, '-1234.565', { currency: 'SAR', symbol: false })).toBe('-1,234.57')
  })

  it('writes a zero without a sign', () => {
    const formatting = createFormatting(context())

    expect(formatMoney(formatting, '-0.0001', { symbol: false })).toBe('0.000')
    expect(formatMoney(formatting, '-0.000', { symbol: false })).toBe('0.000')
    expect(formatMoney(formatting, '0', { symbol: false })).toBe('0.000')
  })

  it('writes the authoritative total and the exact balance of a document', () => {
    const formatting = createFormatting(context())

    const total = sumMoney(['1234.567', '0.001'], 'KWD')
    const balance = subMoney('1234.567', '0.001', 'KWD')

    expect(formatMoney(formatting, total, { symbol: false })).toBe('1,234.568')
    expect(formatMoney(formatting, balance, { symbol: false })).toBe('1,234.566')

    // The presentation consumed the exact result and changed neither of them.
    expect(total).toBe('1234.568')
    expect(balance).toBe('1234.566')
  })

  it('does not change the amount it is given', () => {
    const formatting = createFormatting(context())
    const source = '1234.566'

    formatMoney(formatting, source, { symbol: false })

    expect(source).toBe('1234.566')
  })

  it('reads a value it cannot use as the placeholder of the layer', () => {
    const formatting = createFormatting(context())

    expect(formatMoney(formatting, null, { symbol: false })).toBe('-')
    expect(formatMoney(formatting, undefined, { symbol: false })).toBe('-')
    expect(formatMoney(formatting, 'abc', { symbol: false })).toBe('-')
  })
})

describe('Station 2.7: the measured cost of the money of the formatting layer', () => {
  const OriginalNumberFormat = Intl.NumberFormat

  it('builds no new formatter for an amount that is already warm', () => {
    const spy = jest
      .spyOn(Intl, 'NumberFormat')
      .mockImplementation(
        ((locale?: string, options?: Intl.NumberFormatOptions) =>
          new OriginalNumberFormat(locale, options)) as unknown as typeof Intl.NumberFormat,
      )

    try {
      const formatting = createFormatting(context())
      formatMoney(formatting, '1234.500', { symbol: false })

      // The resources of a language are built once for the process and read by
      // every context of that language (review round 1, finding 2), so the
      // count of this first amount is the count of a cold process at most: it
      // is no longer a construction of the context.
      const warm = spy.mock.calls.length

      for (let index = 0; index < 100; index += 1) {
        formatMoney(formatting, '1234.500', { symbol: false })
      }

      expect(spy.mock.calls.length).toBe(warm)
    } finally {
      spy.mockRestore()
    }
  })

  it('builds the resources of a language once for every context of that language', () => {
    const spy = jest
      .spyOn(Intl, 'NumberFormat')
      .mockImplementation(
        ((locale?: string, options?: Intl.NumberFormatOptions) =>
          new OriginalNumberFormat(locale, options)) as unknown as typeof Intl.NumberFormat,
      )

    try {
      const first = createFormatting(context())
      formatMoney(first, '1234.500', { symbol: false })

      spy.mockClear()

      // The context of another row of a list, with the settings of the same
      // screen: it reads the resources the process already built.
      const second = createFormatting(context())
      for (let index = 0; index < 100; index += 1) {
        formatMoney(second, '1234.500', { symbol: false })
      }

      expect(spy.mock.calls.length).toBe(0)
    } finally {
      spy.mockRestore()
    }
  })

  it('builds the same number of formatters for one amount and for a hundred', () => {
    const spy = jest
      .spyOn(Intl, 'NumberFormat')
      .mockImplementation(
        ((locale?: string, options?: Intl.NumberFormatOptions) =>
          new OriginalNumberFormat(locale, options)) as unknown as typeof Intl.NumberFormat,
      )

    try {
      const one = createFormatting(context())
      formatMoney(one, '1234.500', { symbol: false })
      const oneConstructions = spy.mock.calls.length

      spy.mockClear()

      const many = createFormatting(context())
      for (let index = 0; index < 100; index += 1) {
        formatMoney(many, '1234.500', { symbol: false })
      }
      const manyConstructions = spy.mock.calls.length

      expect(manyConstructions).toBe(oneConstructions)
    } finally {
      spy.mockRestore()
    }
  })
})
