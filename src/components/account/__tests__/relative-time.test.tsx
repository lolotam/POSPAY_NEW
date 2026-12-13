/**
 * Station 2.7 (2.7c, T030) — the relative time of the account header.
 *
 * The units the header always used, the absolute fallback after seven days,
 * the language of the screen and one clock for the whole list.
 */
import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { IntlTestProvider } from '@/test-utils/intl'
import { FormattingClockProvider } from '@/components/i18n/FormattingClockProvider'
import { useRelativeTime } from '../relative-time'

/** The clock of the screen. */
const CLOCK = new Date('2026-01-10T09:00:00Z')

function wrapper(locale: 'ar' | 'en') {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <IntlTestProvider locale={locale}>
        <FormattingClockProvider referenceTime={CLOCK}>{children}</FormattingClockProvider>
      </IntlTestProvider>
    )
  }
}

describe('the relative time of the account header', () => {
  it('keeps the units of the header', () => {
    const { result } = renderHook(() => useRelativeTime(), { wrapper: wrapper('en') })
    // The moment of the list is optional: the list states it or the screen
    // clock answers it.
    const relative = result.current as unknown as (date: string, now?: Date) => string

    expect(relative('2026-01-10T08:59:30Z', CLOCK)).toBe('Just now')
    expect(relative('2026-01-10T08:57:00Z', CLOCK)).toBe('3m ago')
    expect(relative('2026-01-10T06:00:00Z', CLOCK)).toBe('3h ago')
    expect(relative('2026-01-08T09:00:00Z', CLOCK)).toBe('2d ago')
  })

  it('falls back to the absolute date after seven days', () => {
    const { result } = renderHook(() => useRelativeTime(), { wrapper: wrapper('en') })

    expect(result.current('2026-01-02T09:00:00Z', CLOCK)).toBe('01/02/2026')
  })

  it.each(['2026-01-10T08:57:00', '2023-02-29T12:30:00Z'])('rejects invalid instant %s', (date) => {
    const { result } = renderHook(() => useRelativeTime(), { wrapper: wrapper('en') })

    expect(result.current(date)).toBe('-')
  })

  it('writes the words and the absolute date in the language of the screen', () => {
    const { result } = renderHook(() => useRelativeTime(), { wrapper: wrapper('ar') })
    const relative = result.current as unknown as (date: string, now?: Date) => string

    expect(relative('2026-01-10T08:59:30Z', CLOCK)).toBe('الآن')
    expect(relative('2026-01-10T08:57:00Z', CLOCK)).toBe('قبل 3 دقائق')
    expect(relative('2026-01-10T06:00:00Z', CLOCK)).toBe('قبل 3 ساعات')
    expect(relative('2026-01-02T09:00:00Z', CLOCK)).toBe('02/01/2026')
  })

  it('reads one clock for the list when the caller states none', () => {
    const { result } = renderHook(() => useRelativeTime(), { wrapper: wrapper('en') })
    const relative = result.current as unknown as (date: string, now?: Date) => string

    expect(typeof relative).toBe('function')
    expect(() => relative('2026-01-10T08:57:00Z')).not.toThrow()
    expect(relative('2026-01-10T08:57:00Z')).toBe('3m ago')
    expect(relative('2026-01-10T08:59:30Z')).toBe('Just now')
  })
})
