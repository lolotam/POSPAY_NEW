/**
 * The guard of the session (POSPAY #6, item 2).
 *
 * A request that answers 401 does not always mean the session is over: the
 * cookie may have expired between two renewals, and one renewal brings it
 * back. So a request that answers 401 is asked once more, after the session
 * has been renewed, and it is tried once more.
 *
 * The session of the user ends only when the server says there is no session,
 * or when the request answers 401 again after a renewal that worked. A server
 * that answers 5xx, or a network that breaks, says nothing — and nothing is
 * decided from it.
 */

import * as React from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import { ActivityTracker } from '@/components/auth/ActivityTracker'
import { SessionValidator } from '@/components/auth/SessionValidator'

const mockSignOut = jest.fn()

jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: jest.fn(),
    replace: jest.fn(),
    prefetch: jest.fn(),
    back: jest.fn(),
  }),
  usePathname: () => '',
  useSearchParams: () => new URLSearchParams(),
}))

// The session is one object for the whole test: a new one on every render
// would run the effect of the component again and again.
const mockSession = {
  data: { user: { id: 'u-1', email: 'seller@example.com' } },
  status: 'authenticated' as const,
  update: jest.fn(),
}

jest.mock('next-auth/react', () => ({
  useSession: () => mockSession,
  signOut: (...args: unknown[]) => mockSignOut(...args),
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

/**
 * A fetch that answers every URL with its own queue of answers. The last
 * answer of a queue answers every call that follows it.
 */
function installFetch(routes: Record<string, Array<() => Response>>): jest.Mock {
  const fetchMock = jest.fn(async (input: unknown) => {
    const url = String(input)
    for (const [path, queue] of Object.entries(routes)) {
      if (!url.includes(path)) continue
      const next = queue.length > 1 ? queue.shift()! : queue[0]
      return next()
    }
    return answer(200, {})
  })
  global.fetch = fetchMock as unknown as typeof fetch
  return fetchMock
}

/** The calls that went to one endpoint. */
function callsTo(fetchMock: jest.Mock, path: string): unknown[][] {
  return fetchMock.mock.calls.filter((call) => String(call[0]).includes(path))
}

const sessionBody = { user: { id: 'u-1' }, expires: '2099-01-01T00:00:00.000Z' }

describe('The heartbeat of the activity tracker', () => {
  beforeEach(() => {
    mockSignOut.mockClear()
    localStorage.clear()
  })

  it('tries a heartbeat that answered 401 once more after the renewal', async () => {
    const fetchMock = installFetch({
      '/api/auth/heartbeat': [() => answer(401), () => answer(200, { valid: true })],
      '/api/auth/session': [() => answer(200, sessionBody)],
    })

    render(<ActivityTracker scope="company" tenantSlug="acme" />)

    await waitFor(() => {
      expect(callsTo(fetchMock, '/api/auth/heartbeat').length).toBe(2)
    })

    expect(callsTo(fetchMock, '/api/auth/session').length).toBe(1)
    expect(mockSignOut).not.toHaveBeenCalled()
  })

  it('signs the user out when the heartbeat answers 401 again after the renewal', async () => {
    const fetchMock = installFetch({
      '/api/auth/heartbeat': [() => answer(401)],
      '/api/auth/session': [() => answer(200, sessionBody)],
    })

    render(<ActivityTracker scope="company" tenantSlug="acme" />)

    await waitFor(() => {
      expect(mockSignOut).toHaveBeenCalledTimes(1)
    })

    expect(callsTo(fetchMock, '/api/auth/heartbeat').length).toBe(2)
    expect(callsTo(fetchMock, '/api/auth/session').length).toBe(1)
  })

  it('signs the user out when the session answers that there is no session', async () => {
    const fetchMock = installFetch({
      '/api/auth/heartbeat': [() => answer(401)],
      '/api/auth/session': [() => answer(401)],
    })

    render(<ActivityTracker scope="company" tenantSlug="acme" />)

    await waitFor(() => {
      expect(mockSignOut).toHaveBeenCalledTimes(1)
    })

    // The session is gone: there is nothing to try again.
    expect(callsTo(fetchMock, '/api/auth/heartbeat').length).toBe(1)
    expect(callsTo(fetchMock, '/api/auth/session').length).toBe(1)
  })

  it('signs the user out when a frozen tab answers that there is no session', async () => {
    // The cookie of the tab was frozen for longer than its fifteen minutes:
    // the endpoint answers that there is no session.
    const fetchMock = installFetch({
      '/api/auth/heartbeat': [() => answer(401)],
      '/api/auth/session': [() => answer(200, null)],
    })

    render(<ActivityTracker scope="company" tenantSlug="acme" />)

    await waitFor(() => {
      expect(mockSignOut).toHaveBeenCalledTimes(1)
    })

    expect(callsTo(fetchMock, '/api/auth/heartbeat').length).toBe(1)
    expect(callsTo(fetchMock, '/api/auth/session').length).toBe(1)
  })

  it('keeps the session when the heartbeat answers 500', async () => {
    const fetchMock = installFetch({
      '/api/auth/heartbeat': [() => answer(500, { valid: false, reason: 'Heartbeat error' })],
    })

    render(<ActivityTracker scope="company" tenantSlug="acme" />)

    await waitFor(() => {
      expect(callsTo(fetchMock, '/api/auth/heartbeat').length).toBeGreaterThan(0)
    })

    expect(mockSignOut).not.toHaveBeenCalled()
    expect(callsTo(fetchMock, '/api/auth/session').length).toBe(0)
  })

  it('signs the user out when the heartbeat answers 401 again, even while the server does not answer', async () => {
    // The heartbeat answers 401 a second time after the only retry. That is
    // the end of the session: a server that did not answer the renewal says
    // nothing, but the refusal of the request is the answer of the server.
    const fetchMock = installFetch({
      '/api/auth/heartbeat': [() => answer(401)],
      '/api/auth/session': [() => answer(502)],
    })

    render(<ActivityTracker scope="company" tenantSlug="acme" />)

    await waitFor(() => {
      expect(mockSignOut).toHaveBeenCalledTimes(1)
    })

    expect(callsTo(fetchMock, '/api/auth/heartbeat').length).toBe(2)
    expect(callsTo(fetchMock, '/api/auth/session').length).toBe(1)
  })

  it('tells the login page of the company why the heartbeat ended the session (S-08)', async () => {
    installFetch({
      '/api/auth/heartbeat': [() => answer(401)],
      '/api/auth/session': [() => answer(401)],
    })

    render(<ActivityTracker scope="company" tenantSlug="acme" />)

    await waitFor(() => {
      expect(mockSignOut).toHaveBeenCalledTimes(1)
    })

    expect(mockSignOut).toHaveBeenCalledWith({
      callbackUrl: '/c/acme/login?reason=revoked',
      redirect: true,
    })
  })
})

describe('The validation of the session', () => {
  beforeEach(() => {
    mockSignOut.mockClear()
    localStorage.clear()
  })

  it('tries a validation that answered 401 once more after the renewal', async () => {
    const fetchMock = installFetch({
      '/api/auth/validate': [() => answer(401), () => answer(200, { valid: true })],
      '/api/auth/session': [() => answer(200, sessionBody)],
    })

    render(
      <SessionValidator scope="company" tenantSlug="acme">
        <p>the screen of the till</p>
      </SessionValidator>,
    )

    await waitFor(() => {
      expect(screen.getByText('the screen of the till')).toBeInTheDocument()
    })

    expect(callsTo(fetchMock, '/api/auth/validate').length).toBe(2)
    expect(callsTo(fetchMock, '/api/auth/session').length).toBe(1)
    expect(mockSignOut).not.toHaveBeenCalled()
  })

  it('signs the user out when the validation answers 401 again after the renewal', async () => {
    const fetchMock = installFetch({
      '/api/auth/validate': [() => answer(401)],
      '/api/auth/session': [() => answer(200, sessionBody)],
    })

    render(
      <SessionValidator scope="company" tenantSlug="acme">
        <p>the screen of the till</p>
      </SessionValidator>,
    )

    await waitFor(() => {
      expect(mockSignOut).toHaveBeenCalledTimes(1)
    })

    expect(callsTo(fetchMock, '/api/auth/validate').length).toBe(2)
  })

  it('signs the user out when the validation answers 401 again, even while the server does not answer', async () => {
    const fetchMock = installFetch({
      '/api/auth/validate': [() => answer(401)],
      '/api/auth/session': [() => answer(502)],
    })

    render(
      <SessionValidator scope="company" tenantSlug="acme">
        <p>the screen of the till</p>
      </SessionValidator>,
    )

    await waitFor(() => {
      expect(mockSignOut).toHaveBeenCalledTimes(1)
    })

    expect(callsTo(fetchMock, '/api/auth/validate').length).toBe(2)
  })

  it('ends the session once when the server answers with a user that has no id', async () => {
    // The server that is not changed answers with a user whose id is empty:
    // that is not a session, and the session of the user ends. One sign out,
    // and no loop of signs out.
    const fetchMock = installFetch({
      '/api/auth/validate': [() => answer(401)],
      '/api/auth/session': [() => answer(200, { user: { id: '' } })],
    })

    render(
      <SessionValidator scope="company" tenantSlug="acme">
        <p>the screen of the till</p>
      </SessionValidator>,
    )

    await waitFor(() => {
      expect(mockSignOut).toHaveBeenCalledTimes(1)
    })

    // The server said there is no session: there is nothing to try again.
    expect(callsTo(fetchMock, '/api/auth/validate').length).toBe(1)
    expect(callsTo(fetchMock, '/api/auth/session').length).toBe(1)
  })

  it('keeps the screen when the validation answers 500', async () => {
    const fetchMock = installFetch({
      '/api/auth/validate': [() => answer(500, { valid: false, reason: 'Validation error' })],
    })

    render(
      <SessionValidator scope="company" tenantSlug="acme">
        <p>the screen of the till</p>
      </SessionValidator>,
    )

    await waitFor(() => {
      expect(screen.getByText('the screen of the till')).toBeInTheDocument()
    })

    expect(mockSignOut).not.toHaveBeenCalled()
    expect(callsTo(fetchMock, '/api/auth/session').length).toBe(0)
  })

  it('tells the login page of the company why the session ended (S-08)', async () => {
    installFetch({
      '/api/auth/validate': [() => answer(401)],
      '/api/auth/session': [() => answer(401)],
    })

    render(
      <SessionValidator scope="company" tenantSlug="acme">
        <p>the screen of the till</p>
      </SessionValidator>,
    )

    await waitFor(() => {
      expect(mockSignOut).toHaveBeenCalledTimes(1)
    })

    expect(mockSignOut).toHaveBeenCalledWith({
      callbackUrl: '/c/acme/login?reason=revoked',
      redirect: true,
    })
  })

  it('keeps the plain login page for a session of the account (S-08)', async () => {
    installFetch({
      '/api/auth/validate': [() => answer(401)],
      '/api/account-auth/session': [() => answer(401)],
    })

    render(
      <SessionValidator scope="account">
        <p>the screen of the account</p>
      </SessionValidator>,
    )

    await waitFor(() => {
      expect(mockSignOut).toHaveBeenCalledTimes(1)
    })

    expect(mockSignOut).toHaveBeenCalledWith({ callbackUrl: '/login', redirect: true })
  })
})
