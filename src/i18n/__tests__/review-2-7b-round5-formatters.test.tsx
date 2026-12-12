/**
 * Station 2.7b, review round 5: the rows of a list share their formatters.
 *
 * These tests fail on 2d3ef38c (review round 4): every row that calls
 * `useFormatting()` builds a context of its own, and every context builds the
 * `Intl.NumberFormat` and `Intl.DateTimeFormat` instances of its own counts and
 * dates. A hundred rows build a hundred times the formatters of one row
 * (review round 4, GitHub bot finding P2).
 *
 * The formatters are shared by locale and options through a bounded cache of
 * the process, the way `moneyLocaleOf` shares the resources of a money locale,
 * so the cache may not grow without end either.
 */
import { render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { IntlTestProvider } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { FormattingClockProvider } from '@/components/i18n/FormattingClockProvider'
import { useFormatting } from '@/hooks/useFormatting'
import { createFormatting, type FormattingContext } from '../formatting'

const REFERENCE = new Date('2026-01-02T09:00:00Z')

const COMPANY: CompanyContext = {
  tenantId: 'tenant-a',
  tenantSlug: 'tenant-a',
  tenantName: 'Tenant A',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '24h',
  timezone: 'Asia/Kuwait',
  locale: 'en',
}

const CONTEXT: FormattingContext = {
  locale: 'en',
  channel: 'screen',
  dateFormat: 'DD/MM/YYYY' as FormattingContext['dateFormat'],
  timeFormat: '24h' as FormattingContext['timeFormat'],
  timeZone: 'Asia/Kuwait',
  currency: 'KWD',
  referenceTime: REFERENCE,
}

function Providers({ children }: { children: ReactNode }) {
  return (
    <IntlTestProvider>
      <CompanyContextProvider value={COMPANY}>
        <FormattingClockProvider referenceTime={REFERENCE}>{children}</FormattingClockProvider>
      </CompanyContextProvider>
    </IntlTestProvider>
  )
}

/** One row of a list: it reads the formatters of its own client adapter. */
function Row({ index }: { index: number }) {
  const formatting = useFormatting()
  return (
    <li>
      {formatting.formatCount(1234567 + index)} {formatting.formatCivilDate('2026-01-02')}{' '}
      {formatting.formatDateTime('2026-01-01T21:05:00Z')}
    </li>
  )
}

const OriginalNumberFormat = Intl.NumberFormat
const OriginalDateTimeFormat = Intl.DateTimeFormat
const OriginalRelativeTimeFormat = Intl.RelativeTimeFormat

describe('2.7b review round 5: the rows of a list share their formatters', () => {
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

  /** The text of a list of rows, and the formatters the rows built for it. */
  function renderRows(count: number): { text: string; constructions: number } {
    resetCounts()
    const { container, unmount } = render(
      <Providers>
        {Array.from({ length: count }, (_, index) => (
          <Row key={index} index={index} />
        ))}
      </Providers>,
    )
    const made = constructions()
    const text = container.textContent ?? ''
    unmount()
    return { text, constructions: made }
  }

  it('builds the same formatters for one row and for a hundred rows', () => {
    // The warm-up pays for the answers of the runtime the first row asks for,
    // so the two measurements below read the same steady state.
    renderRows(1)

    const one = renderRows(1)
    const many = renderRows(100)

    expect(many.constructions).toBe(one.constructions)
    // A row of a hundred rows reads the values of the first row.
    expect(many.text.slice(0, one.text.length)).toBe(one.text)
  })

  it('drops the formatters of an old context once the cache is full', () => {
    // Every zone the runtime knows is a set of date formatters of its own.
    const zones = Intl.supportedValuesOf('timeZone')
    const formattingOf = (timeZone: string) => createFormatting({ ...CONTEXT, timeZone })

    // The formatters of the first zone are in the cache.
    formattingOf(zones[0]).formatDateTime('2026-01-01T21:05:00Z')
    resetCounts()
    formattingOf(zones[0]).formatDateTime('2026-01-01T21:05:00Z')
    expect(constructions()).toBe(0)

    // More formatters than the cache keeps: it cannot hold them all.
    for (let index = 1; index <= 200; index += 1) {
      formattingOf(zones[index]).formatDateTime('2026-01-01T21:05:00Z')
    }

    resetCounts()
    formattingOf(zones[0]).formatDateTime('2026-01-01T21:05:00Z')

    // An unbounded cache would still answer with the formatters it holds.
    expect(constructions()).toBeGreaterThan(0)
  })
})

describe('2.7b GitHub bot P3: a bare time honours the seconds option', () => {
  it('formatDateTime shows the seconds of a bare time when asked', () => {
    const formatting = createFormatting(CONTEXT)
    expect(formatting.formatDateTime('14:30:45', { seconds: true })).toBe(
      formatting.formatWallTime('14:30:45', { seconds: true }),
    )
    expect(formatting.formatDateTime('14:30:45', { seconds: true })).toContain('45')
  })
})

describe('2.7b GitHub bot P2: an offset with out-of-range minutes is not an instant', () => {
  it.each(['2026-01-02T12:00:00+02:60', '2026-01-02T12:00:00+00:99'])('rejects %s', (value) => {
    const formatting = createFormatting(CONTEXT)
    expect(formatting.formatInstant(value)).toBe('-')
    expect(formatting.formatRelativeTime(value)).toBe('-')
  })
})
