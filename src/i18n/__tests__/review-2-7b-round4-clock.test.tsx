/**
 * Station 2.7b, review round 4: the two clocks of the station.
 *
 * These tests fail on 74cdf63d:
 * - the clock of the screen is the prop of the layout, and a client navigation
 *   does not render the layout again, so every page after the first one is
 *   measured from the instant of the first page;
 * - outside a React request the process keeps one epoch for the life of the
 *   process, so a route handler, a cron job or a receipt channel measures its
 *   relative times from the instant the process first asked for a clock.
 */
import { render, screen } from '@testing-library/react'
import { IntlTestProvider } from '@/test-utils/intl'
import { FormattingClockProvider } from '@/components/i18n/FormattingClockProvider'
import { useFormatting } from '@/hooks/useFormatting'
import { getRequestClock, resetRequestClock } from '@/i18n/formatting-clock'

const FIRST_PAGE = '/c/acme/sales'
let mockPathname = FIRST_PAGE

jest.mock('next/navigation', () => ({
  ...jest.requireActual('next/navigation'),
  usePathname: () => mockPathname,
}))

const T0 = new Date('2026-01-02T09:00:00Z')
/** The moment of the event the screen shows: three minutes before the first page loaded. */
const EVENT = new Date('2026-01-02T08:57:00Z').toISOString()
/** The instant of the page the client navigates to. */
const LATER = new Date('2026-01-02T09:30:00Z')

function Probe() {
  const formatting = useFormatting()
  return <span data-testid="relative">{formatting.formatRelativeTime(EVENT)}</span>
}

describe('2.7b review round 4: the clock of the screen follows the navigation', () => {
  beforeEach(() => {
    mockPathname = FIRST_PAGE
  })

  it('measures the first page from the instant of its own rendering', () => {
    jest.useFakeTimers().setSystemTime(T0)
    try {
      render(
        <IntlTestProvider>
          <FormattingClockProvider referenceTime={T0}>
            <Probe />
          </FormattingClockProvider>
        </IntlTestProvider>,
      )

      expect(screen.getByTestId('relative').textContent).toBe('3 minutes ago')
    } finally {
      jest.useRealTimers()
    }
  })

  it('measures the page of a client navigation from its own instant', () => {
    jest.useFakeTimers().setSystemTime(T0)
    try {
      const tree = (referenceTime: Date) => (
        <IntlTestProvider>
          <FormattingClockProvider referenceTime={referenceTime}>
            <Probe />
          </FormattingClockProvider>
        </IntlTestProvider>
      )
      const { rerender } = render(tree(T0))

      // A client navigation: the layout is not rendered again, so the provider
      // keeps its state and its first instant, while the new page is rendered
      // thirty minutes later.
      mockPathname = '/c/acme/customers'
      jest.setSystemTime(LATER)
      rerender(tree(T0))

      expect(screen.getByTestId('relative').textContent).toBe('33 minutes ago')
    } finally {
      jest.useRealTimers()
    }
  })

  it('keeps the instant of the server when the layout renders again', () => {
    jest.useFakeTimers().setSystemTime(T0)
    try {
      const tree = (referenceTime: Date) => (
        <IntlTestProvider>
          <FormattingClockProvider referenceTime={referenceTime}>
            <Probe />
          </FormattingClockProvider>
        </IntlTestProvider>
      )
      const { rerender } = render(tree(T0))

      // The layout rendered again (a full load): the instant of the new
      // rendering is the instant of the server.
      rerender(tree(LATER))

      expect(screen.getByTestId('relative').textContent).toBe('33 minutes ago')
    } finally {
      jest.useRealTimers()
    }
  })
})

describe('2.7b review round 4: the clock outside a React request', () => {
  it('measures a rendering outside a React request from its own instant', async () => {
    jest.useFakeTimers().setSystemTime(T0)
    try {
      resetRequestClock()
      const first = await getRequestClock()
      expect(first.getTime()).toBe(T0.getTime())

      // A cron job, a route handler or a receipt channel asks again, later.
      jest.setSystemTime(LATER)
      const second = await getRequestClock()

      expect(second.getTime()).toBe(LATER.getTime())
    } finally {
      jest.useRealTimers()
      resetRequestClock()
    }
  })
})
