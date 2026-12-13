/**
 * The cross-tab sync of the session (POSPAY #6, item 3).
 *
 * The user leaves the application only when the server answers that there is
 * no session. A server that answers 5xx while it restarts, a network that
 * breaks, or an answer that cannot be read say nothing about the session —
 * and nothing is decided from them. The user stays where they are, and the
 * next check answers for itself.
 */

import { act, renderHook, waitFor } from '@testing-library/react'
import { useAuthSync } from '@/hooks/useAuthSync'

const mockPush = jest.fn()

jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: (...args: unknown[]) => mockPush(...args),
    replace: jest.fn(),
    prefetch: jest.fn(),
    back: jest.fn(),
  }),
  usePathname: () => '',
  useSearchParams: () => new URLSearchParams(),
}))

/** An answer of the server, with the body it carries. */
function answer(status: number, body?: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      if (body === undefined) throw new SyntaxError('Unexpected end of JSON input')
      return body
    },
  } as unknown as Response
}

/** A fetch that answers the session endpoint with one answer. */
function installFetch(status: number, body?: unknown): jest.Mock {
  const fetchMock = jest.fn(async () => answer(status, body))
  global.fetch = fetchMock as unknown as typeof fetch
  return fetchMock
}

/** Lets every answer of the server arrive. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

/** The tab takes the focus again. */
async function focusTheTab(): Promise<void> {
  await act(async () => {
    window.dispatchEvent(new Event('focus'))
  })
}

describe('The check of the session', () => {
  beforeEach(() => {
    mockPush.mockClear()
    localStorage.clear()
  })

  it('keeps the user where they are when the server answers 502', async () => {
    const fetchMock = installFetch(502)

    renderHook(() =>
      useAuthSync({ pageType: 'protected', scope: 'company', sessionUrl: '/api/auth/session' }),
    )

    await focusTheTab()
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled()
    })
    await settle()

    expect(mockPush).not.toHaveBeenCalled()
  })

  it('keeps the user where they are when the network breaks', async () => {
    const fetchMock = jest.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
    global.fetch = fetchMock as unknown as typeof fetch

    renderHook(() =>
      useAuthSync({ pageType: 'protected', scope: 'company', sessionUrl: '/api/auth/session' }),
    )

    await focusTheTab()
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled()
    })
    await settle()

    expect(mockPush).not.toHaveBeenCalled()
  })

  it('keeps the user where they are when the answer has no body', async () => {
    const fetchMock = installFetch(200)

    renderHook(() =>
      useAuthSync({ pageType: 'protected', scope: 'company', sessionUrl: '/api/auth/session' }),
    )

    await focusTheTab()
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled()
    })
    await settle()

    expect(mockPush).not.toHaveBeenCalled()
  })

  it('sends the user to the login page when the server answers 401', async () => {
    installFetch(401)

    renderHook(() =>
      useAuthSync({ pageType: 'protected', scope: 'company', sessionUrl: '/api/auth/session' }),
    )

    await focusTheTab()

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith('/login')
    })
  })

  it('sends the user to the login page when a frozen tab comes back without a session', async () => {
    // The tab was frozen for longer than the fifteen minutes of the cookie.
    // The endpoint answers that there is no session: the session of the user
    // is over, and the user goes back to the login page.
    installFetch(200, null)

    renderHook(() =>
      useAuthSync({ pageType: 'protected', scope: 'company', sessionUrl: '/api/auth/session' }),
    )

    await focusTheTab()

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith('/login')
    })
  })

  it('sends the user to the login page when the answer carries no user', async () => {
    installFetch(200, {})

    renderHook(() =>
      useAuthSync({ pageType: 'protected', scope: 'company', sessionUrl: '/api/auth/session' }),
    )

    await focusTheTab()

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith('/login')
    })
  })

  it('sends the user to the login page when the answer carries a user with an empty id', async () => {
    // The answer of a company session that was invalidated: the user is
    // there, and its id is empty. That is not a session.
    installFetch(200, { user: { id: '' } })

    renderHook(() =>
      useAuthSync({ pageType: 'protected', scope: 'company', sessionUrl: '/api/auth/session' }),
    )

    await focusTheTab()

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith('/login')
    })
  })

  it('sends the user to the login page when the answer carries a user with no id', async () => {
    installFetch(200, { user: {} })

    renderHook(() =>
      useAuthSync({ pageType: 'protected', scope: 'company', sessionUrl: '/api/auth/session' }),
    )

    await focusTheTab()

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith('/login')
    })
  })

  it('asks the session endpoint once when the tab comes back to the front', async () => {
    // The tab comes back with a focus and a visibility at the same time.
    // One renewal answers for both.
    const fetchMock = installFetch(200, { user: { id: 'u-1' } })

    renderHook(() =>
      useAuthSync({ pageType: 'protected', scope: 'company', sessionUrl: '/api/auth/session' }),
    )

    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      document.dispatchEvent(new Event('visibilitychange'))
      await Promise.resolve()
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(mockPush).not.toHaveBeenCalled()
  })
})
