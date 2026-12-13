/**
 * The session of the browser, and the renewal of its cookie.
 *
 * The cookie of a session lives fifteen minutes, and the only call that signs
 * it again is a call of the session endpoint. Every answer of that endpoint
 * renews the cookie, so the call is both the check of the session and the
 * renewal of it.
 *
 * The answer of the endpoint is read as a state, and not as a yes or a no: a
 * server that answers 5xx while it restarts, a network that breaks, or an
 * answer that cannot be read say nothing about the session, and nothing is
 * decided from them.
 */

import type { Session } from 'next-auth'

/**
 * The state of a session, as the session endpoint answers it.
 *
 * - `authenticated`: the endpoint answered with a user that is signed in.
 *   The session lives, and the cookie of that answer has just been signed
 *   again.
 * - `unauthenticated`: the endpoint answered that there is no session (a
 *   401, or a body without a user). The session is over.
 * - `unknown`: the endpoint did not answer: a 5xx, a network that breaks, or
 *   a body that cannot be read. Nothing is known about the session.
 */
export type SessionState = 'authenticated' | 'unauthenticated' | 'unknown'

/**
 * The answer of the session endpoint: the state of the session, and the
 * session that the answer carries.
 *
 * The session is there only when the answer says that the user is signed in:
 * a body without a user, or with a user that has no id, says that the
 * session is over, and it is not a session to hand to the provider.
 */
export interface SessionAnswer {
  state: SessionState
  session: Session | null
}

/**
 * How often a tab asks the server to sign the cookie of its session again.
 *
 * The cookie of a session lives fifteen minutes (see `src/lib/auth/index.ts`),
 * so a tab that asks every five minutes keeps its session alive for as long
 * as the tab is open, even when nobody touches the screen.
 */
export const SESSION_RENEWAL_INTERVAL_SECONDS = 300

/**
 * How long a renewal waits for the answer of the server.
 *
 * A request that is not answered is a request that never ends: the tab keeps
 * it, and every renewal after it waits for the same answer. So the request
 * is given a time to answer, and a request that did not answer in that time
 * says nothing about the session.
 */
export const SESSION_REFRESH_TIMEOUT_MS = 15_000

/**
 * Whether a user of an answer is a user that is signed in.
 *
 * A user with an empty id is not a user: the answer of a company session
 * that was invalidated carries a user whose id is empty, and such an answer
 * says that the session is over.
 */
export function hasSignedInUser(user: unknown): boolean {
  if (typeof user !== 'object' || user === null) return false

  const id = (user as { id?: unknown }).id
  return typeof id === 'string' && id.trim() !== ''
}

/**
 * The state of a session, as the body of the session endpoint answers it.
 *
 * A body without a user, and a body with a user that has no id, are both the
 * end of the session.
 */
export function classifySessionBody(body: unknown): SessionState {
  if (typeof body !== 'object' || body === null) return 'unauthenticated'

  const user = (body as { user?: unknown }).user
  return hasSignedInUser(user) ? 'authenticated' : 'unauthenticated'
}

/**
 * The identity of a session: the user, and the company the session belongs to.
 *
 * A check that answers late says nothing about the session that is here now:
 * the user may have signed in again, and the company may have changed, while
 * the check was running. So the identity is taken when a check starts, and it
 * is compared with the identity of the session before the check is believed.
 */
export interface SessionIdentity {
  userId: string
  tenantId: string
}

/**
 * The identity of a session, as the provider of the layouts holds it.
 *
 * A session that is not there has no identity: an empty user, and an empty
 * company.
 */
export function identityOfSession(session: unknown): SessionIdentity {
  if (typeof session !== 'object' || session === null) return { userId: '', tenantId: '' }

  const user = (session as { user?: unknown }).user
  if (typeof user !== 'object' || user === null) return { userId: '', tenantId: '' }

  const { id, tenantId } = user as { id?: unknown; tenantId?: unknown }
  return {
    userId: typeof id === 'string' ? id : '',
    tenantId: typeof tenantId === 'string' ? tenantId : '',
  }
}

/**
 * Whether two identities are the identity of one session.
 */
export function isSameIdentity(a: SessionIdentity, b: SessionIdentity): boolean {
  return a.userId === b.userId && a.tenantId === b.tenantId
}

/**
 * The claims of a session, as one text.
 *
 * Two sessions with the same claims are the same session for the tab, even
 * when the moment of their end is not: the cookie is signed again at every
 * renewal, so the moment of the end is a new one every time. The claims are
 * what the pages of the tab read, so they are what is compared.
 */
export function sessionClaims(session: unknown): string {
  return JSON.stringify(sortedClaims(session))
}

/**
 * The value of a claim, with its keys in one order, and without the moment
 * of the end of the session.
 */
function sortedClaims(value: unknown): unknown {
  if (value === undefined) return null

  if (Array.isArray(value)) return value.map(sortedClaims)

  if (typeof value === 'object' && value !== null) {
    const claims: Record<string, unknown> = {}
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      if (key === 'expires') continue
      claims[key] = sortedClaims((value as Record<string, unknown>)[key])
    }
    return claims
  }

  return value
}

/**
 * Asks the session endpoint about the session, and renews the cookie with the
 * answer.
 *
 * The endpoint is the only call that signs the cookie again, so this call is
 * both the check of the session and its renewal.
 */
export async function refreshSession(sessionUrl: string): Promise<SessionState> {
  const answer = await refreshSessionWithBody(sessionUrl)
  return answer.state
}

/**
 * Asks the session endpoint about the session, renews the cookie with the
 * answer, and gives the session of the answer back.
 *
 * The session of the answer is what the provider of the tab has to hold: the
 * role of the user, the company, and the modules of the tab can change while
 * the tab is open, and a renewal that sees it says so.
 */
export async function refreshSessionWithBody(sessionUrl: string): Promise<SessionAnswer> {
  // The request is given up on when it is not answered in time: a request
  // that never answers would keep the tab from asking again, and the cookie
  // of the session would end while the server is back.
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), SESSION_REFRESH_TIMEOUT_MS)

  try {
    let response: Response
    try {
      response = await fetch(sessionUrl, {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store',
        signal: controller.signal,
      })
    } catch {
      // The request never reached the server, or it was given up on:
      // nothing is known about the session.
      return { state: 'unknown', session: null }
    }

    if (response.status === 401) {
      return { state: 'unauthenticated', session: null }
    }

    if (!response.ok) {
      // A 5xx is the answer of the server, not the answer about the session.
      return { state: 'unknown', session: null }
    }

    let body: unknown
    try {
      body = await response.json()
    } catch {
      // An empty body, or a body that cannot be read: nothing is known.
      return { state: 'unknown', session: null }
    }

    const state = classifySessionBody(body)
    return { state, session: state === 'authenticated' ? (body as Session) : null }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * What to do with a request that answered 401.
 *
 * A 401 does not always mean the session is over: the cookie may have
 * expired between two renewals, and one renewal brings it back. So the
 * session is asked once more — that call renews the cookie — and the
 * request is tried once more.
 *
 * The session of the user ends when the server answers that there is no
 * session, or when the request answers 401 again after that one retry. That
 * second refusal is the answer of the server, and it is decisive: a server
 * that did not answer the renewal says nothing about the session, but the
 * request itself was refused.
 *
 * Returns true when the session of the user is over.
 *
 * The renewal of the session may be given, when the owner of the session
 * keeps one check at a time: the check of this call is then that one check,
 * and it answers for every check that runs beside it.
 */
export async function resolveUnauthorized(
  request: () => Promise<Response>,
  sessionUrl: string,
  refresh?: () => Promise<SessionState>
): Promise<boolean> {
  // The check of the owner of the session is the one check of the tab, and it
  // answers for every check that runs beside it.
  const state = await (refresh ? refresh() : refreshSession(sessionUrl))

  if (state === 'unauthenticated') {
    // The server says there is no session: there is nothing to try again.
    return true
  }

  const retry = await request()

  if (retry.status !== 401) {
    // The request works: the session lives.
    return false
  }

  // The request answers 401 again, after the only retry. The session of the
  // user is over.
  return true
}
