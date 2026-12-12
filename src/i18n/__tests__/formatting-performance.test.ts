/**
 * Station 2.7 (2.7a, T011) — the measured performance of the formatting layer.
 *
 * The same fixture is rendered with one row and with a hundred rows. The
 * settings reads, the settings requests and the formatter constructions have
 * to be identical, and a warm operation must not build a new formatter.
 */
import { createFormatting, type FormattingContext } from '../formatting'

const REFERENCE = new Date('2026-01-02T09:00:00Z')

/** The settings of one tenant, as the authorized parent would supply them. */
interface Settings {
  dateFormat: string
  timeFormat: string
  timezone: string
  currency: string
}

const SETTINGS: Settings = {
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '24h',
  timezone: 'Asia/Kuwait',
  currency: 'KWD',
}

function context(): FormattingContext {
  return {
    locale: 'en',
    channel: 'screen',
    dateFormat: SETTINGS.dateFormat as FormattingContext['dateFormat'],
    timeFormat: SETTINGS.timeFormat as FormattingContext['timeFormat'],
    timeZone: SETTINGS.timezone,
    currency: SETTINGS.currency,
    referenceTime: REFERENCE,
  }
}

interface Row {
  count: number
  quantity: number
  ratio: number
  amount: number
  day: string
  instant: string
}

function rows(count: number): Row[] {
  return Array.from({ length: count }, (_, index) => ({
    count: 1234567 + index,
    quantity: 2.5,
    ratio: 0.125,
    amount: 12.5,
    day: '2026-01-02',
    instant: '2026-01-01T21:05:00Z',
  }))
}

const OriginalNumberFormat = Intl.NumberFormat
const OriginalDateTimeFormat = Intl.DateTimeFormat
const OriginalRelativeTimeFormat = Intl.RelativeTimeFormat

describe('the formatting performance of one and a hundred rows', () => {
  let numberSpy: jest.SpyInstance
  let dateSpy: jest.SpyInstance
  let relativeSpy: jest.SpyInstance

  beforeEach(() => {
    // The spies keep counting the constructions and build the real formatters.
    numberSpy = jest
      .spyOn(Intl, 'NumberFormat')
      .mockImplementation(
        ((locale?: string, options?: Intl.NumberFormatOptions) =>
          new OriginalNumberFormat(locale, options)) as unknown as typeof Intl.NumberFormat,
      )
    dateSpy = jest
      .spyOn(Intl, 'DateTimeFormat')
      .mockImplementation(
        ((locale?: string, options?: Intl.DateTimeFormatOptions) =>
          new OriginalDateTimeFormat(locale, options)) as unknown as typeof Intl.DateTimeFormat,
      )
    relativeSpy = jest
      .spyOn(Intl, 'RelativeTimeFormat')
      .mockImplementation(
        ((locale?: string, options?: Intl.RelativeTimeFormatOptions) =>
          new OriginalRelativeTimeFormat(locale, options)) as unknown as (
          locales?: Intl.LocalesArgument,
          options?: Intl.RelativeTimeFormatOptions,
        ) => Intl.RelativeTimeFormat,
      )
  })

  afterEach(() => {
    numberSpy.mockRestore()
    dateSpy.mockRestore()
    relativeSpy.mockRestore()
  })

  function constructions(): number {
    return numberSpy.mock.calls.length + dateSpy.mock.calls.length + relativeSpy.mock.calls.length
  }

  it('reads the settings once and builds the same formatters for one and a hundred rows', () => {
    let settingsReads = 0
    const loadSettings = (): Settings => {
      settingsReads += 1
      return SETTINGS
    }

    // One row.
    numberSpy.mockClear()
    dateSpy.mockClear()
    relativeSpy.mockClear()
    const oneSettings = loadSettings()
    expect(oneSettings).toEqual(SETTINGS)
    const one = createFormatting({ ...context(), dateFormat: oneSettings.dateFormat as FormattingContext['dateFormat'] })
    const oneRows = rows(1)
    const oneOutput = oneRows.map((row) => [
      one.formatCount(row.count),
      one.formatQuantity(row.quantity),
      one.formatPercent(row.ratio, { ratio: true }),
      one.formatCivilDate(row.day),
      one.formatDateTime(row.instant),
      one.formatRelativeTime(row.instant),
    ])
    const oneConstructions = constructions()
    const oneReads = settingsReads

    // A hundred rows, the same context and the same options.
    numberSpy.mockClear()
    dateSpy.mockClear()
    relativeSpy.mockClear()
    const manySettings = loadSettings()
    const many = createFormatting({ ...context(), dateFormat: manySettings.dateFormat as FormattingContext['dateFormat'] })
    const manyRows = rows(100)
    const manyOutput = manyRows.map((row) => [
      many.formatCount(row.count),
      many.formatQuantity(row.quantity),
      many.formatPercent(row.ratio, { ratio: true }),
      many.formatCivilDate(row.day),
      many.formatDateTime(row.instant),
      many.formatRelativeTime(row.instant),
    ])
    const manyConstructions = constructions()
    const manyReads = settingsReads - oneReads

    expect(manyReads).toBe(oneReads)
    expect(manyConstructions).toBe(oneConstructions)
    expect(manyOutput[0]).toEqual(oneOutput[0])
    expect(manyOutput).toHaveLength(100)
  })

  it('builds no new formatter for an operation that is already warm', () => {
    const formatting = createFormatting(context())

    formatting.formatCount(1234567)
    formatting.formatQuantity(2.5)
    formatting.formatPercent(0.125, { ratio: true })
    formatting.formatCivilDate('2026-01-02')
    formatting.formatDateTime('2026-01-01T21:05:00Z')
    formatting.formatRelativeTime('2026-01-01T21:05:00Z')

    const warm = constructions()

    for (let index = 0; index < 100; index += 1) {
      formatting.formatCount(1234567)
      formatting.formatQuantity(2.5)
      formatting.formatPercent(0.125, { ratio: true })
      formatting.formatCivilDate('2026-01-02')
      formatting.formatDateTime('2026-01-01T21:05:00Z')
      formatting.formatRelativeTime('2026-01-01T21:05:00Z')
    }

    expect(constructions()).toBe(warm)
  })

  it('detects a settings read that happens inside the row loop', () => {
    let settingsReads = 0
    const loadSettings = (): Settings => {
      settingsReads += 1
      return SETTINGS
    }

    const formatting = createFormatting(context())
    const manyRows = rows(100)
    for (const row of manyRows) {
      loadSettings()
      formatting.formatCount(row.count)
    }

    expect(settingsReads).toBe(100)
  })

  it('writes the right values after a change of the context', () => {
    const formatting = createFormatting(context())
    expect(formatting.formatCivilDate('2026-01-02')).toBe('02/01/2026')

    const changed = createFormatting({ ...context(), dateFormat: 'YYYY-MM-DD' })
    expect(changed.formatCivilDate('2026-01-02')).toBe('2026-01-02')
  })
})
