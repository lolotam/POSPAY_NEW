/**
 * Station 2.7 (2.7a, T010) — the client adapter of the formatting factory.
 *
 * Both languages, same-route switching, changed tenant settings, an absent
 * company context, the shared initial clock, stable formatter references for
 * an unchanged context and the invalidation after a relevant change.
 */
import { render, screen } from '@testing-library/react'
import { IntlTestProvider } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { FormattingClockProvider } from '@/components/i18n/FormattingClockProvider'
import { useFormatting } from '../useFormatting'
import type { Formatting, FormattingChannel } from '@/i18n/formatting'

const CLOCK = new Date('2026-01-02T09:00:00Z')

function company(overrides: Partial<CompanyContext> = {}): CompanyContext {
  return {
    tenantId: 'tenant-a',
    tenantSlug: 'tenant-a',
    tenantName: 'Tenant A',
    businessType: 'retail',
    role: 'owner',
    isOwner: true,
    currency: 'KWD',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h',
    timezone: 'Asia/Kuwait',
    ...overrides,
  }
}

const seen: Formatting[] = []

function Probe({
  options,
  onFormatting,
}: {
  options?: Parameters<typeof useFormatting>[0]
  onFormatting?: (formatting: Formatting) => void
}) {
  const formatting = useFormatting(options)
  seen.push(formatting)
  onFormatting?.(formatting)
  return (
    <div>
      <span data-testid="date">{formatting.formatCivilDate('2026-01-02')}</span>
      <span data-testid="count">{formatting.formatCount(1234567)}</span>
      <span data-testid="relative">{formatting.formatRelativeTime('2026-01-02T08:57:00Z')}</span>
      <span data-testid="instant">{formatting.formatDateTime('2026-01-01T21:05:00Z')}</span>
    </div>
  )
}

interface TreeOptions {
  locale?: 'ar' | 'en'
  company?: CompanyContext | null
  clock?: Date | null
  options?: Parameters<typeof useFormatting>[0]
}

function tree({ locale = 'en', company: value = null, clock = CLOCK, options }: TreeOptions) {
  const probe = <Probe options={options} />
  const content = clock ? (
    <FormattingClockProvider referenceTime={clock}>{probe}</FormattingClockProvider>
  ) : (
    probe
  )
  return (
    <IntlTestProvider locale={locale}>
      {value ? (
        <CompanyContextProvider value={value}>{content}</CompanyContextProvider>
      ) : (
        content
      )}
    </IntlTestProvider>
  )
}

describe('the client adapter of the formatting factory', () => {
  beforeEach(() => {
    seen.length = 0
  })

  it('reads both languages', () => {
    const { rerender } = render(tree({ locale: 'en' }))
    expect(screen.getByTestId('relative')).toHaveTextContent('3 minutes ago')

    rerender(tree({ locale: 'ar' }))
    expect(screen.getByTestId('relative')).toHaveTextContent('قبل 3 دقائق')
  })

  it('follows a language change on the same route', () => {
    const { rerender } = render(tree({ locale: 'en', company: company() }))
    expect(screen.getByTestId('date')).toHaveTextContent('02/01/2026')

    rerender(tree({ locale: 'en', company: company({ dateFormat: 'YYYY-MM-DD' }) }))
    expect(screen.getByTestId('date')).toHaveTextContent('2026-01-02')
  })

  it('follows a change of the tenant settings', () => {
    const { rerender } = render(tree({ company: company({ timeFormat: '12h' }) }))
    expect(screen.getByTestId('instant')).toHaveTextContent('12:05 AM')

    rerender(tree({ company: company({ timeFormat: '24h' }) }))
    expect(screen.getByTestId('instant')).toHaveTextContent('00:05')
  })

  it('lets the language decide when the tenant setting is empty', () => {
    render(tree({ company: company({ dateFormat: '' }) }))
    expect(screen.getByTestId('date')).toHaveTextContent('01/02/2026')
  })

  it('lets the language decide when the tenant setting is unknown', () => {
    render(tree({ company: company({ dateFormat: 'nonsense' }) }))
    expect(screen.getByTestId('date')).toHaveTextContent('01/02/2026')
  })

  it('works without a company context', () => {
    render(tree({ company: null }))
    // No tenant context: the language convention and the deterministic zone.
    expect(screen.getByTestId('date')).toHaveTextContent('01/02/2026')
    expect(screen.getByTestId('instant')).toHaveTextContent('12:05 AM')
  })

  it('shares the initial clock of the screen', () => {
    render(
      <IntlTestProvider locale="en">
        <FormattingClockProvider referenceTime={CLOCK}>
          <Probe />
          <Probe />
        </FormattingClockProvider>
      </IntlTestProvider>,
    )
    const relatives = screen.getAllByTestId('relative')
    expect(relatives).toHaveLength(2)
    expect(relatives[0]).toHaveTextContent('3 minutes ago')
    expect(relatives[1]).toHaveTextContent('3 minutes ago')
  })

  it('keeps the formatter references stable while the context does not change', () => {
    const { rerender } = render(tree({ company: company() }))
    const first = seen[seen.length - 1]
    rerender(tree({ company: company() }))
    expect(seen[seen.length - 1]).toBe(first)
  })

  it('rebuilds the formatters after a relevant change', () => {
    const { rerender } = render(tree({ company: company() }))
    const first = seen[seen.length - 1]

    rerender(tree({ company: company({ timezone: 'UTC' }) }))
    expect(seen[seen.length - 1]).not.toBe(first)
    expect(screen.getByTestId('instant')).toHaveTextContent('9:05 PM')
  })

  it('accepts an authorized business zone through the effective context', () => {
    render(
      tree({
        company: company(),
        options: { timeZone: 'America/New_York' } satisfies Parameters<typeof useFormatting>[0],
      }),
    )
    expect(screen.getByTestId('instant')).toHaveTextContent('4:05 PM')
  })

  it('accepts the channel of the surface', () => {
    const channel: FormattingChannel = 'receipt'
    render(tree({ company: company(), options: { channel } }))
    expect(screen.getByTestId('count')).toHaveTextContent('1,234,567')
  })
})
