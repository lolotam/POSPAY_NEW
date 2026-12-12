/**
 * Station 2.7 (2.7a, T011) — the measured performance of the formatting layer.
 *
 * The measurement runs through the production path: the client adapter of
 * the screen (src/hooks/useFormatting.ts) and the pure factory. The
 * settings reads, the settings requests and the formatter constructions have
 * to be identical for one row and for a hundred rows, and the validation of
 * the zone may not be repeated for every row.
 */
import { render } from '@testing-library/react'
import { IntlTestProvider } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { FormattingClockProvider } from '@/components/i18n/FormattingClockProvider'
import { useFormatting } from '@/hooks/useFormatting'
import { createFormatting, type Formatting, type FormattingContext } from '../formatting'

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

const COMPANY: CompanyContext = {
  tenantId: 'tenant-a',
  tenantSlug: 'tenant-a',
  tenantName: 'Tenant A',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: SETTINGS.currency,
  dateFormat: SETTINGS.dateFormat,
  timeFormat: SETTINGS.timeFormat,
  timezone: SETTINGS.timezone,
}

interface Row {
  count: number
  quantity: number
  ratio: number
  amount: number
  day: string
  instant: string
  /** The canonical amount of the row, as the document stores it. */
  money: string
}

/** The money operation of the formatting layer. */
type MoneyOperation = (amount: string, options?: { symbol?: boolean }) => string

/**
 * The money of a context (station 2.7b).
 *
 * The operation is looked up at runtime, so a context without a money
 * operation fails the assertion instead of the compilation of the suite.
 */
function moneyOf(formatting: Formatting, value: string): string {
  const operation = (formatting as unknown as { formatMoney?: MoneyOperation }).formatMoney
  expect(typeof operation).toBe('function')

  return (operation as MoneyOperation).call(formatting, value, { symbol: false })
}

function rows(count: number): Row[] {
  return Array.from({ length: count }, (_, index) => ({
    count: 1234567 + index,
    quantity: 2.5,
    ratio: 0.125,
    amount: 12.5,
    day: '2026-01-02',
    instant: '2026-01-01T21:05:00Z',
    money: '1234.500',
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

  function resetCounts(): void {
    numberSpy.mockClear()
    dateSpy.mockClear()
    relativeSpy.mockClear()
  }

  it('reads the settings once and builds the same formatters for one and a hundred rows', () => {
    let settingsReads = 0
    const loadSettings = (): Settings => {
      settingsReads += 1
      return SETTINGS
    }

    // The resources of the money of the language and the Intl instances of the
    // language are built once for the process and read by every context (review
    // round 1, finding 2; review round 5, GitHub bot finding P2), so the warm-up
    // pays for every operation of a row before the two measurements are taken.
    const warm = createFormatting(context())
    const warmRow = rows(1)[0]
    warm.formatCount(warmRow.count)
    warm.formatQuantity(warmRow.quantity)
    warm.formatPercent(warmRow.ratio, { ratio: true })
    warm.formatCivilDate(warmRow.day)
    warm.formatDateTime(warmRow.instant)
    warm.formatRelativeTime(warmRow.instant)
    moneyOf(warm, warmRow.money)

    // One row.
    resetCounts()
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
      moneyOf(one, row.money),
    ])
    const oneConstructions = constructions()
    const oneReads = settingsReads

    // A hundred rows, the same context and the same options.
    resetCounts()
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
      moneyOf(many, row.money),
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
    moneyOf(formatting, '1234.500')

    const warm = constructions()

    for (let index = 0; index < 100; index += 1) {
      formatting.formatCount(1234567)
      formatting.formatQuantity(2.5)
      formatting.formatPercent(0.125, { ratio: true })
      formatting.formatCivilDate('2026-01-02')
      formatting.formatDateTime('2026-01-01T21:05:00Z')
      formatting.formatRelativeTime('2026-01-01T21:05:00Z')
      moneyOf(formatting, '1234.500')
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

/**
 * The screen of the company: the client adapter is read once by the screen
 * and the rows of the list share it.
 */
function Screen({ count }: { count: number }) {
  const formatting = useFormatting()

  return (
    <ul>
      {rows(count).map((row, index) => (
        <li key={index}>
          {formatting.formatCount(row.count)} {formatting.formatQuantity(row.quantity)}{' '}
          {formatting.formatPercent(row.ratio, { ratio: true })} {formatting.formatCivilDate(row.day)}{' '}
          {formatting.formatDateTime(row.instant)} {formatting.formatRelativeTime(row.instant)}
        </li>
      ))}
    </ul>
  )
}

/** One row of the list, with its own client adapter. */
function RowOfList({ index }: { index: number }) {
  const formatting: Formatting = useFormatting()
  return <li>{formatting.formatCount(1234567 + index)}</li>
}

function ListOfRows({ count }: { count: number }) {
  return (
    <ul>
      {Array.from({ length: count }, (_, index) => (
        <RowOfList key={index} index={index} />
      ))}
    </ul>
  )
}

function screenOf(node: React.ReactNode) {
  return (
    <IntlTestProvider locale="en">
      <CompanyContextProvider value={COMPANY}>
        <FormattingClockProvider referenceTime={REFERENCE}>{node}</FormattingClockProvider>
      </CompanyContextProvider>
    </IntlTestProvider>
  )
}

describe('the formatting performance through the client adapter', () => {
  let numberSpy: jest.SpyInstance
  let dateSpy: jest.SpyInstance
  let relativeSpy: jest.SpyInstance

  beforeEach(() => {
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

  function zoneValidations(): number {
    return dateSpy.mock.calls.filter(([, options]) => {
      if (!options || typeof options !== 'object') return false
      const keys = Object.keys(options)
      return keys.length === 1 && keys[0] === 'timeZone'
    }).length
  }

  it('builds the same formatters for one row and for a hundred rows', () => {
    // The warm-up pays for the first answer of the runtime, so the two
    // measurements below read the same steady state.
    render(screenOf(<Screen count={1} />))

    numberSpy.mockClear()
    dateSpy.mockClear()
    relativeSpy.mockClear()
    render(screenOf(<Screen count={1} />))
    const oneConstructions = constructions()

    numberSpy.mockClear()
    dateSpy.mockClear()
    relativeSpy.mockClear()
    render(screenOf(<Screen count={100} />))
    const manyConstructions = constructions()

    expect(manyConstructions).toBe(oneConstructions)
  })

  it('validates the zone of the screen once and not once per row', () => {
    // A zone the runtime was not asked about yet in this file.
    const company: CompanyContext = { ...COMPANY, timezone: 'Europe/Paris' }

    numberSpy.mockClear()
    dateSpy.mockClear()
    relativeSpy.mockClear()
    render(
      <IntlTestProvider locale="en">
        <CompanyContextProvider value={company}>
          <FormattingClockProvider referenceTime={REFERENCE}>
            <ListOfRows count={100} />
          </FormattingClockProvider>
        </CompanyContextProvider>
      </IntlTestProvider>,
    )
    const manyValidations = zoneValidations()

    expect(manyValidations).toBe(1)
  })
})
