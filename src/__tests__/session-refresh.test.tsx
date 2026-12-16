/**
 * The session of an open tab (POSPAY #6, round 3).
 *
 * The provider of next-auth turns a 502 or a broken network into a session
 * that is not there: a poll that fails is a null session, and a null session
 * is the end of the session of the user. So the provider does not poll any
 * more, and the tab asks the server on its own: one call every five minutes,
 * and one call when the tab comes back to the front.
 *
 * The provider of these tests is the real one, and the network is mocked
 * where it happens: the answers of the server are the only thing that is
 * made up.
 */

import * as React from 'react'
import { act, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { SessionProvider, useSession } from 'next-auth/react'
import type { Session } from 'next-auth'
import { SessionValidator } from '@/components/auth/SessionValidator'
import { PermissionGuard } from '@/components/auth/PermissionGuard'
import {
  refreshSession,
  SESSION_REFRESH_TIMEOUT_MS,
  SESSION_RENEWAL_INTERVAL_SECONDS,
} from '@/lib/auth/session-refresh'

const mockSignOut = jest.fn()

// The provider of next-auth is the real one: the way it answers a poll that
// fails is the thing under test. Only the sign-out is a stand-in, because
// the real one sends the browser to another page.
jest.mock('next-auth/react', () => {
  const actual = jest.requireActual<Record<string, unknown>>('next-auth/react')
  return {
    ...actual,
    signOut: (...args: unknown[]) => mockSignOut(...args),
  }
})

// The permission of the user is not the thing under test: the guard of the
// page asks for it, and the owner of a company has every permission.
jest.mock('@/lib/auth/roles', () => ({
  hasPermission: (role: string) => Boolean(role),
}))

/**
 * A BroadcastChannel for the browser of the test.
 *
 * jsdom knows no BroadcastChannel, and the provider of next-auth listens to
 * one to hear that another tab asked about the session. So the browser of
 * the test gets one: the messages of a channel are the messages of every
 * channel of the same name, and a channel does not hear itself.
 */
class TestBroadcastChannel {
  /** The channels of the browser, by name. */
  private static readonly rooms = new Map<string, Set<TestBroadcastChannel>>()

  /** The messages that were posted on a channel of the browser. */
  static posted = 0

  private readonly name: string
  private readonly listeners = new Set<(event: { data: unknown }) => void>()

  constructor(name: string) {
    this.name = name
    const room = TestBroadcastChannel.rooms.get(name) ?? new Set<TestBroadcastChannel>()
    room.add(this)
    TestBroadcastChannel.rooms.set(name, room)
  }

  postMessage(data: unknown): void {
    TestBroadcastChannel.posted += 1
    const room = TestBroadcastChannel.rooms.get(this.name)
    if (!room) return
    for (const channel of room) {
      // A channel does not hear its own messages.
      if (channel === this) continue
      for (const listener of channel.listeners) listener({ data })
    }
  }

  addEventListener(type: string, listener: (event: { data: unknown }) => void): void {
    if (type === 'message') this.listeners.add(listener)
  }

  removeEventListener(type: string, listener: (event: { data: unknown }) => void): void {
    if (type === 'message') this.listeners.delete(listener)
  }

  close(): void {
    TestBroadcastChannel.rooms.get(this.name)?.delete(this)
  }
}

;(globalThis as unknown as { BroadcastChannel: unknown }).BroadcastChannel = TestBroadcastChannel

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

/** One answer of the server. */
type Answer = () => Response | Promise<Response>

/**
 * A queue of answers: the last answer of the queue answers every call that
 * follows it.
 */
function queue(...answers: Answer[]): Answer {
  let taken = 0
  return () => answers[Math.min(taken++, answers.length - 1)]()
}

/** The session of the provider: a signed-in user of the company. */
function sessionOf(id: string, tenantId = 'tenant-1', role = 'owner'): Session {
  return {
    user: {
      id,
      accountId: null,
      email: 'seller@example.com',
      name: 'The Seller',
      role,
      tenantId,
      tenantSlug: 'acme',
      tenantName: 'Acme',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company',
    },
    expires: '2099-01-01T00:00:00.000Z',
  }
}

/** The answers of the server, one for every endpoint of the tab. */
interface Server {
  session?: Answer
  sessionUpdate?: Answer
  validate?: Answer
  csrf?: Answer
}

/**
 * A request that is given up on ends like a request that is given up on: it
 * is refused, and the refusal says nothing about the session.
 */
function withAbort(
  pending: Response | Promise<Response>,
  init?: RequestInit
): Promise<Response> {
  const response = Promise.resolve(pending)
  const signal = init?.signal
  if (!signal) return response

  return Promise.race([
    response,
    new Promise<never>((_resolve, reject) => {
      signal.addEventListener('abort', () => {
        const error = new Error('The request was given up on')
        error.name = 'AbortError'
        reject(error)
      })
    }),
  ])
}

/** A network that answers with the answers of the server. */
function installFetch(server: Server = {}): jest.Mock {
  const sessionAnswer = server.session ?? (() => answer(200, sessionOf('u-1')))
  const sessionUpdate = server.sessionUpdate ?? (() => answer(200, sessionOf('u-1')))
  const validateAnswer = server.validate ?? (() => answer(200, { valid: true }))
  const csrfAnswer = server.csrf ?? (() => answer(200, { csrfToken: 'csrf-token' }))

  const fetchMock = jest.fn((input: unknown, init?: RequestInit) => {
    const url = String(input)

    if (url.includes('/api/auth/validate')) return Promise.resolve(validateAnswer())
    if (url.includes('/api/auth/csrf')) return Promise.resolve(csrfAnswer())
    if (url.includes('/api/auth/session')) {
      // The provider writes the session with a POST; the tab reads it with a
      // GET, and only the GET is a renewal.
      const pending = init?.method === 'POST' ? sessionUpdate() : sessionAnswer()
      return withAbort(pending, init)
    }

    return Promise.resolve(answer(200, {}))
  })

  global.fetch = fetchMock as unknown as typeof fetch
  return fetchMock
}

/** The calls that asked the session endpoint for a renewal. */
function sessionCalls(fetchMock: jest.Mock): unknown[][] {
  return fetchMock.mock.calls.filter((call) => {
    const url = String(call[0])
    const init = call[1] as { method?: string } | undefined
    return url.includes('/api/auth/session') && init?.method !== 'POST'
  })
}

/** Lets every answer of the server arrive. */
async function settle(): Promise<void> {
  await act(async () => {
    for (let turn = 0; turn < 10; turn += 1) {
      await Promise.resolve()
    }
  })
}

/** The update of the provider, so the test can change the session. */
let updateSession: ((data: unknown) => Promise<unknown>) | null = null

/** Hands the update of the provider to the test. */
function SessionSwitcher() {
  const { update } = useSession()

  React.useEffect(() => {
    updateSession = update as unknown as (data: unknown) => Promise<unknown>
  }, [update])

  return null
}

/**
 * The tab of the shop: the provider of the layout, and the guard of the
 * session. The provider does not poll, the same as the layouts.
 */
function renderShop(options: { session?: Session | null; reader?: boolean } = {}) {
  updateSession = null

  return renderWithIntl(
    <SessionProvider
      session={options.session === undefined ? sessionOf('u-1') : options.session}
      refetchInterval={0}
      refetchOnWindowFocus={false}
    >
      <SessionSwitcher />
      {options.reader ? <SessionReader /> : null}
      <SessionValidator scope="company" tenantSlug="acme">
        <p>the screen of the till</p>
      </SessionValidator>
    </SessionProvider>,
  )
}

/** What the provider of the tab holds: the state, and the claims of the user. */
function SessionReader() {
  const { data, status } = useSession()
  return (
    <p data-testid="provider">
      {status + ':' + (data?.user?.email ?? 'none') + ':' + (data?.user?.role ?? 'none')}
    </p>
  )
}

/**
 * The tab of the shop with a page that reads the permission of the user:
 * the page says that the user has no access when the provider of the tab
 * has no session.
 */
function renderShopWithGuard() {
  return renderWithIntl(
    <SessionProvider
      session={sessionOf('u-1')}
      refetchInterval={0}
      refetchOnWindowFocus={false}
    >
      <SessionReader />
      <SessionValidator scope="company" tenantSlug="acme">
        <PermissionGuard permission="createSales">
          <p>the screen of the till</p>
        </PermissionGuard>
      </SessionValidator>
    </SessionProvider>,
  )
}

describe('The answer of the session endpoint', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    mockSignOut.mockClear()
    localStorage.clear()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('calls a session with a user authenticated', async () => {
    installFetch({ session: () => answer(200, { user: { id: 'u-1' } }) })
    expect(await refreshSession('/api/auth/session')).toBe('authenticated')
  })

  it('calls a session with an empty user id unauthenticated', async () => {
    // The answer of a company session that was invalidated: the user is
    // there, and its id is empty.
    installFetch({ session: () => answer(200, { user: { id: '' } }) })
    expect(await refreshSession('/api/auth/session')).toBe('unauthenticated')
  })

  it('calls a session with no user id unauthenticated', async () => {
    installFetch({ session: () => answer(200, { user: {} }) })
    expect(await refreshSession('/api/auth/session')).toBe('unauthenticated')
  })

  it('calls a session with no user unauthenticated', async () => {
    installFetch({ session: () => answer(200, { user: null }) })
    expect(await refreshSession('/api/auth/session')).toBe('unauthenticated')
  })

  it('calls a server that does not answer unknown', async () => {
    installFetch({ session: () => answer(502) })
    expect(await refreshSession('/api/auth/session')).toBe('unknown')
  })
})

describe('The session of an open tab', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    mockSignOut.mockClear()
    localStorage.clear()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('keeps the session when the server answers 502, and asks again on the next tick', async () => {
    const fetchMock = installFetch({
      session: queue(() => answer(502), () => answer(200, sessionOf('u-1'))),
    })

    renderShop()
    await settle()

    // Nothing is asked at the opening of the tab: the session of the server
    // is already in hand.
    expect(sessionCalls(fetchMock).length).toBe(0)

    await act(async () => {
      await jest.advanceTimersByTimeAsync(SESSION_RENEWAL_INTERVAL_SECONDS * 1000)
    })

    // A server that did not answer says nothing about the session.
    expect(sessionCalls(fetchMock).length).toBe(1)
    expect(mockSignOut).not.toHaveBeenCalled()
    expect(screen.getByText('the screen of the till')).toBeInTheDocument()

    await act(async () => {
      await jest.advanceTimersByTimeAsync(SESSION_RENEWAL_INTERVAL_SECONDS * 1000)
    })

    // The next tick asks again, and the session is still there.
    expect(sessionCalls(fetchMock).length).toBe(2)
    expect(mockSignOut).not.toHaveBeenCalled()
    expect(screen.getByText('the screen of the till')).toBeInTheDocument()
  })

  it('asks the session endpoint once every five minutes, and stops when the tab is closed', async () => {
    const fetchMock = installFetch()

    const { unmount } = renderShop()
    await settle()

    await act(async () => {
      await jest.advanceTimersByTimeAsync(20 * 60 * 1000)
    })

    // Twenty minutes idle: four calls, one every five minutes.
    expect(sessionCalls(fetchMock).length).toBe(4)
    expect(mockSignOut).not.toHaveBeenCalled()

    unmount()

    await act(async () => {
      await jest.advanceTimersByTimeAsync(20 * 60 * 1000)
    })

    // The tab is closed: nothing is asked any more.
    expect(sessionCalls(fetchMock).length).toBe(4)
  })

  it('asks the session endpoint once when the tab comes back to the front', async () => {
    const fetchMock = installFetch()

    renderShop()
    await settle()

    const before = sessionCalls(fetchMock).length

    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      document.dispatchEvent(new Event('visibilitychange'))
      await Promise.resolve()
    })

    // A focus and a visibility at the same time: one renewal answers for
    // both.
    expect(sessionCalls(fetchMock).length).toBe(before + 1)
    expect(mockSignOut).not.toHaveBeenCalled()

    await act(async () => {
      await jest.advanceTimersByTimeAsync(10 * 60 * 1000)
    })

    // The timer of the tab is the same path: two more renewals in ten
    // minutes, and nothing else.
    expect(sessionCalls(fetchMock).length).toBe(before + 3)
    expect(mockSignOut).not.toHaveBeenCalled()
  })

  it('ends the session once when the server says there is no session', async () => {
    const fetchMock = installFetch({ session: () => answer(401) })

    renderShop()
    await settle()

    await act(async () => {
      await jest.advanceTimersByTimeAsync(SESSION_RENEWAL_INTERVAL_SECONDS * 1000)
    })

    await waitFor(() => {
      expect(mockSignOut).toHaveBeenCalledTimes(1)
    })

    const asked = sessionCalls(fetchMock).length

    await act(async () => {
      await jest.advanceTimersByTimeAsync(SESSION_RENEWAL_INTERVAL_SECONDS * 1000)
    })

    // The session is over: one sign out, and nothing is asked any more.
    expect(mockSignOut).toHaveBeenCalledTimes(1)
    expect(sessionCalls(fetchMock).length).toBe(asked)
  })

  it('ends the session once when the server answers with a user that has no id', async () => {
    // The server that is not changed answers with a user whose id is empty.
    const fetchMock = installFetch({ session: () => answer(200, { user: { id: '' } }) })

    renderShop()
    await settle()

    await act(async () => {
      await jest.advanceTimersByTimeAsync(SESSION_RENEWAL_INTERVAL_SECONDS * 1000)
    })

    await waitFor(() => {
      expect(mockSignOut).toHaveBeenCalledTimes(1)
    })

    const asked = sessionCalls(fetchMock).length

    await act(async () => {
      await jest.advanceTimersByTimeAsync(SESSION_RENEWAL_INTERVAL_SECONDS * 1000)
    })

    // One sign out, and no loop of signs out.
    expect(mockSignOut).toHaveBeenCalledTimes(1)
    expect(sessionCalls(fetchMock).length).toBe(asked)
  })

  it('asks the server before it ends a session that the provider does not have', async () => {
    // The provider says there is no session, and the server does not answer:
    // the session of the user may be alive.
    const fetchMock = installFetch({
      session: queue(() => answer(502), () => answer(401)),
    })

    renderShop({ session: null })
    await settle()

    expect(sessionCalls(fetchMock).length).toBe(1)
    expect(mockSignOut).not.toHaveBeenCalled()

    await act(async () => {
      await jest.advanceTimersByTimeAsync(SESSION_RENEWAL_INTERVAL_SECONDS * 1000)
    })

    // Now the server says there is no session: the session ends.
    await waitFor(() => {
      expect(mockSignOut).toHaveBeenCalledTimes(1)
    })
  })

  it('does not end the session when the user changed while the check was running', async () => {
    let release: ((response: Response) => void) | null = null

    const fetchMock = installFetch({
      session: () => new Promise<Response>((resolve) => {
        release = resolve
      }),
      sessionUpdate: () => answer(200, sessionOf('u-2')),
    })

    renderShop()
    await settle()

    // The tick starts a check that does not answer yet.
    await act(async () => {
      jest.advanceTimersByTime(SESSION_RENEWAL_INTERVAL_SECONDS * 1000)
    })

    expect(sessionCalls(fetchMock).length).toBe(1)

    // The user signs in again, with another user.
    await act(async () => {
      await updateSession!(sessionOf('u-2'))
    })

    // Now the check answers that there is no session.
    await act(async () => {
      release!(answer(200, { user: { id: '' } }))
      await Promise.resolve()
    })

    // The answer is about the session that is not here any more.
    expect(mockSignOut).not.toHaveBeenCalled()
  })
})

describe('The provider of the tab after a failed poll of another tab', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    mockSignOut.mockClear()
    localStorage.clear()
    TestBroadcastChannel.posted = 0
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('gets its session back when the server is back', async () => {
    installFetch({
      session: queue(
        // The poll of the provider, after the message of the other tab.
        () => answer(502),
        // The renewal of the tab, right after the provider lost its session.
        () => answer(502),
        // The renewal of the tab, when the server is back.
        () => answer(200, sessionOf('u-1')),
        // The update of the provider.
        () => answer(200, sessionOf('u-1')),
      ),
    })

    renderShopWithGuard()
    await settle()

    expect(screen.getByText('the screen of the till')).toBeInTheDocument()

    // Another tab asked about the session, and the server did not answer:
    // the provider of this tab has no session now.
    await act(async () => {
      new TestBroadcastChannel('next-auth').postMessage({
        event: 'session',
        data: { trigger: 'getSession' },
      })
      await Promise.resolve()
    })
    await settle()

    expect(screen.getByText('Access Denied')).toBeInTheDocument()
    expect(mockSignOut).not.toHaveBeenCalled()

    const postedBefore = TestBroadcastChannel.posted

    // The server is back: the renewal of the tab finds the session, and the
    // provider of this tab is told about it.
    await act(async () => {
      await jest.advanceTimersByTimeAsync(SESSION_RENEWAL_INTERVAL_SECONDS * 1000)
    })
    await settle()

    expect(screen.getByText('the screen of the till')).toBeInTheDocument()
    expect(screen.queryByText('Access Denied')).toBeNull()
    expect(screen.getByTestId('provider')).toHaveTextContent('authenticated:seller@example.com')
    expect(mockSignOut).not.toHaveBeenCalled()

    // One message for the recovery, and no storm: a renewal that finds the
    // session the provider already has says nothing.
    expect(TestBroadcastChannel.posted - postedBefore).toBe(1)

    await act(async () => {
      await jest.advanceTimersByTimeAsync(SESSION_RENEWAL_INTERVAL_SECONDS * 1000)
    })
    await settle()

    expect(TestBroadcastChannel.posted - postedBefore).toBe(1)
    expect(screen.getByText('the screen of the till')).toBeInTheDocument()
    expect(mockSignOut).not.toHaveBeenCalled()
  })
})

describe('The renewal that is not answered', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    mockSignOut.mockClear()
    localStorage.clear()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('gives up on the request and asks again on the next tick', async () => {
    // A request that is never answered: the server is gone, or the network
    // breaks in a way that no answer and no error come back.
    const fetchMock = installFetch({
      session: () => new Promise<Response>(() => {
        // Never answers.
      }),
    })

    renderShop()
    await settle()

    await act(async () => {
      await jest.advanceTimersByTimeAsync(SESSION_RENEWAL_INTERVAL_SECONDS * 1000)
    })

    expect(sessionCalls(fetchMock).length).toBe(1)

    // The request is given up on after its time, and a request that was
    // given up on says nothing about the session.
    await act(async () => {
      await jest.advanceTimersByTimeAsync(SESSION_REFRESH_TIMEOUT_MS)
    })

    expect(mockSignOut).not.toHaveBeenCalled()
    expect(screen.getByText('the screen of the till')).toBeInTheDocument()

    // The next tick asks again: the request that was pending is gone.
    await act(async () => {
      await jest.advanceTimersByTimeAsync(SESSION_RENEWAL_INTERVAL_SECONDS * 1000)
    })

    expect(sessionCalls(fetchMock).length).toBe(2)
    expect(mockSignOut).not.toHaveBeenCalled()
    expect(screen.getByText('the screen of the till')).toBeInTheDocument()
  })
})

/**
 * The claims of the user in the provider of the tab (POSPAY #6).
 *
 * The role of the user, the company, and the modules of the tab can change
 * while the tab is open. The provider of the tab holds the claims, so a
 * renewal that says that they changed has to tell it: a tab that keeps the
 * claims of an hour ago shows pages that the user may not have any access to
 * any more.
 *
 * A renewal that says the same thing tells the provider nothing: no call,
 * and no message to the other tabs.
 */
describe('The claims of the user in the provider of the tab', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    mockSignOut.mockClear()
    localStorage.clear()
    TestBroadcastChannel.posted = 0
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('shows the new role of the user after the renewal', async () => {
    // The user was a cashier, and the owner of the company made them a
    // manager: the tab has to show the new role.
    const fetchMock = installFetch({
      session: () => answer(200, sessionOf('u-1', 'tenant-1', 'manager')),
    })

    renderShop({ session: sessionOf('u-1', 'tenant-1', 'cashier'), reader: true })
    await settle()

    expect(screen.getByTestId('provider')).toHaveTextContent(
      'authenticated:seller@example.com:cashier',
    )

    await act(async () => {
      await jest.advanceTimersByTimeAsync(SESSION_RENEWAL_INTERVAL_SECONDS * 1000)
    })
    await settle()

    await waitFor(() => {
      expect(screen.getByTestId('provider')).toHaveTextContent(
        'authenticated:seller@example.com:manager',
      )
    })

    // The provider was told about the new claims: one message for the other
    // tabs.
    expect(TestBroadcastChannel.posted).toBe(1)

    await act(async () => {
      await jest.advanceTimersByTimeAsync(SESSION_RENEWAL_INTERVAL_SECONDS * 1000)
    })
    await settle()

    // The next tick says the same thing: the provider is not told again, and
    // the tab asks the server once every tick.
    expect(sessionCalls(fetchMock).length).toBe(3)
    expect(TestBroadcastChannel.posted).toBe(1)
    expect(screen.getByTestId('provider')).toHaveTextContent(
      'authenticated:seller@example.com:manager',
    )
  })

  it('does not tell the provider again when the renewal says the same thing', async () => {
    // The claims of the user did not change. The cookie was signed again, so
    // the moment of the end of the session is a new one, and that is not a
    // change of the claims.
    const fetchMock = installFetch({
      session: () => answer(200, { ...sessionOf('u-1'), expires: '2099-06-01T00:00:00.000Z' }),
    })

    renderShop({ reader: true })
    await settle()

    await act(async () => {
      await jest.advanceTimersByTimeAsync(SESSION_RENEWAL_INTERVAL_SECONDS * 1000)
    })
    await settle()

    // One renewal, and nothing else: the provider was not asked, and no
    // message went to the other tabs.
    expect(sessionCalls(fetchMock).length).toBe(1)
    expect(TestBroadcastChannel.posted).toBe(0)

    await act(async () => {
      await jest.advanceTimersByTimeAsync(SESSION_RENEWAL_INTERVAL_SECONDS * 1000)
    })
    await settle()

    // One renewal every tick, and no storm.
    expect(sessionCalls(fetchMock).length).toBe(2)
    expect(TestBroadcastChannel.posted).toBe(0)
  })
})
