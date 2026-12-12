/**
 * Station 2.7 (2.7c, T028) — the client adapter of the temporal contract.
 *
 * `fDate` and `fDateTime`, the public fields of the preferences, the month
 * and the day period in the language of the screen, a change of the tenant
 * settings on the same route, and the same values on the client and on the
 * server.
 */
import { render, screen } from '@testing-library/react'
import { IntlTestProvider } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { FormattingClockProvider } from '@/components/i18n/FormattingClockProvider'
import { getLocale } from 'next-intl/server'
import { getServerFormatting } from '@/i18n/formatting-server'
import { useDateFormat } from '../useDateFormat'
import { useFormatting } from '../useFormatting'

jest.mock('next-intl/server', () => ({ getLocale: jest.fn() }))

const localeOfRequest = getLocale as unknown as jest.Mock

/** The clock of the screen and of the server. */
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
    timeFormat: '24h',
    timezone: 'Asia/Kuwait',
    locale: 'en',
    ...overrides,
  }
}

function Probe() {
  const { fDate, fDateTime, dateFormat, timeFormat } = useDateFormat()
  const formatting = useFormatting()

  return (
    <div>
      <span data-testid="date">{fDate('2026-01-02')}</span>
      <span data-testid="datetime">{fDateTime('2026-01-01T21:05:00Z')}</span>
      <span data-testid="fields">{`${dateFormat}|${timeFormat}`}</span>
      <span data-testid="month">{formatting.formatCivilDate('2026-01-02', { style: 'long' })}</span>
      <span data-testid="relative">{formatting.formatRelativeTime('2026-01-02T08:57:00Z')}</span>
    </div>
  )
}

interface TreeOptions {
  locale?: 'ar' | 'en'
  company?: CompanyContext
}

function tree(options: TreeOptions = {}) {
  const locale = options.locale ?? 'en'
  const value = options.company ?? company()
  // The language of the screen and the language of the shared context are
  // the same one (deviation 11 of 2.7b).
  const context = value.locale === locale ? value : { ...value, locale }

  return (
    <IntlTestProvider locale={locale}>
      <CompanyContextProvider value={context}>
        <FormattingClockProvider referenceTime={CLOCK}>
          <Probe />
        </FormattingClockProvider>
      </CompanyContextProvider>
    </IntlTestProvider>
  )
}

describe('the date hook of the client', () => {
  beforeEach(() => {
    localeOfRequest.mockReset()
    localeOfRequest.mockResolvedValue('en')
  })

  it('writes the date and the time of the tenant', () => {
    render(tree())

    expect(screen.getByTestId('date')).toHaveTextContent('02/01/2026')
    expect(screen.getByTestId('datetime')).toHaveTextContent('02/01/2026 00:05')
  })

  it('keeps the public fields of the preferences', () => {
    render(tree())

    expect(screen.getByTestId('fields')).toHaveTextContent('DD/MM/YYYY|24h')
  })

  it('writes the month and the day period in the language of the screen', () => {
    const { rerender } = render(tree({ locale: 'en' }))
    expect(screen.getByTestId('month')).toHaveTextContent('January 2, 2026')
    expect(screen.getByTestId('datetime')).toHaveTextContent('00:05')

    rerender(tree({ locale: 'ar', company: company({ timeFormat: '12h' }) }))
    expect(screen.getByTestId('month')).toHaveTextContent('2 يناير 2026')
    expect(screen.getByTestId('month')).not.toHaveTextContent('January')
    expect(screen.getByTestId('datetime')).toHaveTextContent('ص')
  })

  it('follows a change of the tenant settings on the same route', () => {
    const { rerender } = render(tree())
    expect(screen.getByTestId('date')).toHaveTextContent('02/01/2026')
    expect(screen.getByTestId('datetime')).toHaveTextContent('00:05')

    rerender(tree({ company: company({ dateFormat: 'YYYY-MM-DD', timeFormat: '12h' }) }))
    expect(screen.getByTestId('date')).toHaveTextContent('2026-01-02')
    expect(screen.getByTestId('datetime')).toHaveTextContent('12:05 AM')
    expect(screen.getByTestId('fields')).toHaveTextContent('YYYY-MM-DD|12h')
  })

  it('reads an instant in the zone of the tenant, not in the zone of the machine', () => {
    render(tree({ company: company({ timezone: 'UTC' }) }))

    // The machine of the reader is in Kuwait; the zone of the tenant is the
    // one that decides (D6, PM5).
    expect(screen.getByTestId('datetime')).toHaveTextContent('01/01/2026 21:05')
  })

  it('writes the same values on the client and on the server', async () => {
    const { rerender } = render(tree({ locale: 'en' }))

    const server = await getServerFormatting({
      dateFormat: 'DD/MM/YYYY',
      timeFormat: '24h',
      timeZone: 'Asia/Kuwait',
      currency: 'KWD',
      referenceTime: CLOCK,
    })

    expect(screen.getByTestId('date')).toHaveTextContent(server.formatCivilDate('2026-01-02'))
    expect(screen.getByTestId('datetime')).toHaveTextContent(
      server.formatDateTime('2026-01-01T21:05:00Z'),
    )
    expect(screen.getByTestId('relative')).toHaveTextContent(
      server.formatRelativeTime('2026-01-02T08:57:00Z'),
    )

    localeOfRequest.mockResolvedValue('ar')
    rerender(tree({ locale: 'ar' }))

    const arabic = await getServerFormatting({
      dateFormat: 'DD/MM/YYYY',
      timeFormat: '24h',
      timeZone: 'Asia/Kuwait',
      referenceTime: CLOCK,
    })

    expect(screen.getByTestId('date')).toHaveTextContent(arabic.formatCivilDate('2026-01-02'))
    expect(screen.getByTestId('datetime')).toHaveTextContent(
      arabic.formatDateTime('2026-01-01T21:05:00Z'),
    )
  })
})
