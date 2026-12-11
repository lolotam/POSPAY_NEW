/**
 * @jest-environment jsdom
 *
 * The relative time of a session is read from the auth namespace, in the
 * language of the screen. The helper that writes it takes the moment it
 * measures the distance from, so a test pins the clock instead of reading the
 * wall clock.
 */

import { renderHook, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { IntlMessageFormat } from 'intl-messageformat'
import { IntlTestProvider, renderWithIntl } from '@/test-utils/intl'
import { useRelativeTime } from '@/components/account/relative-time'
import enMessages from '../../../../../../messages/en/account.json'
import arMessages from '../../../../../../messages/ar/account.json'
import { SessionsTab } from '../SessionsTab'

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn() },
}))

/** A message of the namespace, formatted the way the screen formats it. */
function message(
  template: string,
  locale: string,
  values: Record<string, string | number>,
): string {
  return new IntlMessageFormat(template, locale).format(values) as string
}

/** The moment the test measures the distance from. */
const FIXED_NOW = new Date('2026-12-11T10:05:00.000Z')

/** A session that was last seen five minutes before FIXED_NOW. */
const SESSION = {
  id: 'session-1',
  scope: 'company',
  tenantSlug: 'demo',
  ipAddress: '10.0.0.7',
  deviceName: 'iPhone 15',
  lastActivityAt: new Date(FIXED_NOW.getTime() - 5 * 60 * 1000).toISOString(),
  createdAt: new Date(FIXED_NOW.getTime() - 60 * 60 * 1000).toISOString(),
  expiresAt: new Date(FIXED_NOW.getTime() + 24 * 60 * 60 * 1000).toISOString(),
  isCurrent: false,
}

/** The provider of a language, for the hook. */
function provider(locale: 'en' | 'ar') {
  return function Provider({ children }: { children: ReactNode }) {
    return <IntlTestProvider locale={locale}>{children}</IntlTestProvider>
  }
}

describe('the relative time of a session', () => {
  it('reads the English phrase of the namespace for a moment minutes old', () => {
    const { result } = renderHook(() => useRelativeTime(), { wrapper: provider('en') })
    const fiveMinutesAgo = new Date(FIXED_NOW.getTime() - 5 * 60 * 1000).toISOString()

    expect(result.current(fiveMinutesAgo, FIXED_NOW)).toBe(
      message(enMessages.common.time.minutesAgo, 'en', { count: 5, countText: '5' }),
    )
  })

  it('reads the Arabic phrase of the namespace for a moment minutes old', () => {
    const { result } = renderHook(() => useRelativeTime(), { wrapper: provider('ar') })
    const fiveMinutesAgo = new Date(FIXED_NOW.getTime() - 5 * 60 * 1000).toISOString()

    expect(result.current(fiveMinutesAgo, FIXED_NOW)).toBe(
      message(arMessages.common.time.minutesAgo, 'ar', { count: 5, countText: '5' }),
    )
  })

  it('reads the phrase of a moment under a minute in both languages', () => {
    const tenSecondsAgo = new Date(FIXED_NOW.getTime() - 10 * 1000).toISOString()

    const english = renderHook(() => useRelativeTime(), { wrapper: provider('en') })
    expect(english.result.current(tenSecondsAgo, FIXED_NOW)).toBe(
      message(enMessages.common.time.justNow, 'en', {}),
    )
    english.unmount()

    const arabic = renderHook(() => useRelativeTime(), { wrapper: provider('ar') })
    expect(arabic.result.current(tenSecondsAgo, FIXED_NOW)).toBe(
      message(arMessages.common.time.justNow, 'ar', {}),
    )
  })
})

describe('the sessions tab', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    // The screen measures the distance from the clock, so the clock is pinned.
    jest.useFakeTimers({ now: FIXED_NOW, doNotFake: ['queueMicrotask', 'nextTick'] })
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      const json = (body: unknown) =>
        ({ ok: true, status: 200, json: async () => body }) as Response
      if (url.startsWith('/api/account/sessions')) return json({ sessions: [SESSION] })
      return json({})
    }) as jest.Mock
  })

  afterEach(() => {
    jest.useRealTimers()
    global.fetch = originalFetch
  })

  it('shows the English relative time of a session', async () => {
    renderWithIntl(<SessionsTab />, { locale: 'en' })

    expect(
      await screen.findByText(
        message(enMessages.settings.sessions.active, 'en', {
          time: message(enMessages.common.time.minutesAgo, 'en', { count: 5, countText: '5' }),
        }),
      ),
    ).toBeInTheDocument()
    expect(screen.getByText(SESSION.deviceName)).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: enMessages.settings.sessions.revoke }),
    ).toBeInTheDocument()
  })

  it('shows the Arabic relative time of a session', async () => {
    renderWithIntl(<SessionsTab />, { locale: 'ar' })

    expect(
      await screen.findByText(
        message(arMessages.settings.sessions.active, 'ar', {
          time: message(arMessages.common.time.minutesAgo, 'ar', { count: 5, countText: '5' }),
        }),
      ),
    ).toBeInTheDocument()
    expect(screen.getByText(SESSION.deviceName)).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: arMessages.settings.sessions.revoke }),
    ).toBeInTheDocument()
  })
})
