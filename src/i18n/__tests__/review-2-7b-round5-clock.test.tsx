/**
 * Station 2.7b, review round 5: the clock of the screen follows a query-only
 * navigation.
 *
 * These tests fail on 2d3ef38c (review round 4): the provider of the screen
 * clock follows the pathname alone, so a client navigation that changes the
 * query only (`?page=1` to `?page=2`) is not a new rendering and the screen
 * keeps the instant of the first page — a list that is thirty minutes old
 * still reads "3 minutes ago" (review round 4, GitHub bot finding P2).
 *
 * The first render still measures from the instant the server handed over, so
 * the hydration of a screen that carries a query never differs.
 */
import { render, screen } from '@testing-library/react'
import { IntlTestProvider } from '@/test-utils/intl'
import { FormattingClockProvider } from '@/components/i18n/FormattingClockProvider'
import { useFormatting } from '@/hooks/useFormatting'

const FIRST_PAGE = '/c/acme/sales'
let mockPathname = FIRST_PAGE
let mockSearch = 'page=1'

jest.mock('next/navigation', () => ({
  ...jest.requireActual('next/navigation'),
  usePathname: () => mockPathname,
  useSearchParams: () => new URLSearchParams(mockSearch),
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

function tree(referenceTime: Date) {
  return (
    <IntlTestProvider>
      <FormattingClockProvider referenceTime={referenceTime}>
        <Probe />
      </FormattingClockProvider>
    </IntlTestProvider>
  )
}

describe('2.7b review round 5: the clock of the screen follows a query-only navigation', () => {
  beforeEach(() => {
    mockPathname = FIRST_PAGE
    mockSearch = 'page=1'
  })

  it('measures the first page from the instant of its own rendering', () => {
    jest.useFakeTimers().setSystemTime(T0)
    try {
      render(tree(T0))

      expect(screen.getByTestId('relative').textContent).toBe('3 minutes ago')
    } finally {
      jest.useRealTimers()
    }
  })

  it('measures the page of a query-only navigation from its own instant', () => {
    jest.useFakeTimers().setSystemTime(T0)
    try {
      const { rerender } = render(tree(T0))
      expect(screen.getByTestId('relative').textContent).toBe('3 minutes ago')

      // The same path, another query: the layout is not rendered again, the
      // provider keeps its state, and the new page is rendered thirty minutes
      // later.
      mockSearch = 'page=2'
      jest.setSystemTime(LATER)
      rerender(tree(T0))

      expect(screen.getByTestId('relative').textContent).toBe('33 minutes ago')
    } finally {
      jest.useRealTimers()
    }
  })

  it('keeps the instant of the server on the first render of a screen that carries a query', () => {
    // The hydration: the client renders a screen whose query is already
    // there, and the first render must read the instant of the server.
    jest.useFakeTimers().setSystemTime(LATER)
    try {
      render(tree(T0))

      expect(screen.getByTestId('relative').textContent).toBe('3 minutes ago')
    } finally {
      jest.useRealTimers()
    }
  })

  it('keeps the instant of the server when the layout renders again', () => {
    jest.useFakeTimers().setSystemTime(T0)
    try {
      const { rerender } = render(tree(T0))

      mockSearch = 'page=2'
      rerender(tree(LATER))

      expect(screen.getByTestId('relative').textContent).toBe('33 minutes ago')
    } finally {
      jest.useRealTimers()
    }
  })
})
