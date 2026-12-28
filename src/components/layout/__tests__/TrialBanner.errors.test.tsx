/**
 * Console and abort hygiene for the trial banner (SAL-P01-ACCESS).
 *
 * A tenant without a subscription row answers 404 by design, and an
 * unexpected server answer is a warning, not a bare rejection the console
 * prints as `undefined`. The banner also hands its read an abort signal, so
 * a teardown cancels the in-flight request instead of letting it surface as
 * `Failed to fetch` noise. A real trial keeps rendering the banner.
 */
import * as React from 'react'
import { act, screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { TrialBanner } from '../TrialBanner'

// The banner asks the session for the role before it shows at all. The hook
// module is replaced so the test does not pull the server-side auth chain
// into jsdom, exactly as the sibling touch-target test does.
const mockUseUserRole = jest.fn<string, []>()
jest.mock('@/hooks', () => ({
  useUserRole: () => mockUseUserRole(),
}))

const TRIAL_END = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString()

describe('TrialBanner console and abort hygiene', () => {
  const originalFetch = global.fetch
  let errorSpy: jest.SpyInstance
  let warnSpy: jest.SpyInstance

  beforeEach(() => {
    mockUseUserRole.mockReturnValue('owner')
    window.localStorage.clear()
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    global.fetch = originalFetch
    errorSpy.mockRestore()
    warnSpy.mockRestore()
  })

  it('stays silent and hidden when the tenant has no subscription (404)', async () => {
    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 404,
      json: async () => ({ error: 'Subscription not found' }),
    })) as unknown as typeof fetch

    const { unmount } = renderWithIntl(<TrialBanner companySlug="acme" />)
    await act(async () => {})
    await act(async () => {})

    expect(screen.queryByRole('link', { name: 'Upgrade Now' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Dismiss' })).not.toBeInTheDocument()
    // The designed 404 of an unprovisioned tenant is not an error the banner
    // may push into the console — not as console.error and not as a warning.
    expect(errorSpy).not.toHaveBeenCalled()
    expect(warnSpy).not.toHaveBeenCalled()
    unmount()
  })

  it('renders the trial banner for a 200 answer with an active trial', async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ status: 'trial', trialEndsAt: TRIAL_END }),
    })) as unknown as typeof fetch

    renderWithIntl(<TrialBanner companySlug="acme" />)

    expect(await screen.findByRole('link', { name: 'Upgrade Now' })).toBeInTheDocument()
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('aborts the in-flight request on unmount and stays silent', async () => {
    let captured: AbortSignal | null | undefined
    global.fetch = jest.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      captured = init?.signal
      return new Promise<Response>((_resolve, reject) => {
        captured?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'))
        })
      })
    }) as unknown as typeof fetch

    const { unmount } = renderWithIntl(<TrialBanner companySlug="acme" />)
    await act(async () => {})
    // The read must carry an abort signal so the teardown can cancel it.
    expect(captured).toBeDefined()

    unmount()
    await act(async () => {})
    await act(async () => {})

    expect(captured?.aborted).toBe(true)
    // The cancellation itself is not an error: no console entry at all.
    expect(errorSpy).not.toHaveBeenCalled()
    expect(warnSpy).not.toHaveBeenCalled()
  })

  it('renders nothing on a 500 without logging a bare undefined error', async () => {
    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 500,
      json: async () => ({ error: 'Internal server error' }),
    })) as unknown as typeof fetch

    const { unmount } = renderWithIntl(<TrialBanner companySlug="acme" />)
    await act(async () => {})
    await act(async () => {})

    expect(screen.queryByRole('link', { name: 'Upgrade Now' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Dismiss' })).not.toBeInTheDocument()
    // An unexpected server answer is reported once, as a warning that carries
    // the status — never as a bare `console.error(undefined)`.
    expect(errorSpy).not.toHaveBeenCalled()
    expect(warnSpy).toHaveBeenCalledTimes(1)
    expect(warnSpy.mock.calls[0]).toEqual(
      expect.arrayContaining([expect.objectContaining({ status: 500 })]),
    )
    unmount()
  })
})
