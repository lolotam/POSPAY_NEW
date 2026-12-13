'use client'

/**
 * The one path that renews the session of a tab (POSPAY #6, round 3).
 *
 * The provider of the layouts polls the session endpoint on its own, and a
 * poll of the provider turns a 502 or a broken network into a null session:
 * the session of the user is alive, and the provider says that it is over.
 * So the provider does not poll any more, and this hook is the only path
 * that asks the server about the session.
 *
 * One path per tab: a timer of five minutes, and a check when the tab comes
 * back to the front. One check at a time, so a check that runs beside another
 * one cannot answer for the other, and the answer of the older check cannot
 * win.
 *
 * The answer is a state, and not a yes or a no: a server that does not
 * answer says nothing about the session, and the session of the user stays.
 */

import { useCallback, useEffect, useRef } from 'react'
import { useSession } from 'next-auth/react'
import {
  refreshSession,
  SESSION_RENEWAL_INTERVAL_SECONDS,
  type SessionIdentity,
  type SessionState,
} from '@/lib/auth/session-refresh'

export interface SessionRenewalOptions {
  /** The endpoint that renews the cookie of the session, and reads it. */
  sessionUrl: string

  /**
   * The identity of the session, as it is when a check starts.
   *
   * A check that answers late may answer about a session that is not here any
   * more, so the identity is taken before the check starts, and it is given
   * back with the answer.
   */
  capture?: () => SessionIdentity

  /** What to do with the answer of a check. */
  onState?: (state: SessionState, checked: SessionIdentity) => void

  /** Whether the tab keeps its session alive (default: true). */
  enabled?: boolean
}

export interface SessionRenewal {
  /** Asks the server about the session now. One check at a time. */
  refresh: () => Promise<SessionState>
}

const NO_IDENTITY: SessionIdentity = { userId: '', tenantId: '' }

export function useSessionRenewal(options: SessionRenewalOptions): SessionRenewal {
  const { sessionUrl, enabled = true } = options

  // The provider of the layouts holds the session of the tab. A poll of
  // another tab that fails leaves the provider with no session, and a
  // session that is not there is the end of the session for every page that
  // reads it. So a renewal that finds the session alive tells the provider
  // about it.
  const { status, update } = useSession()

  // The identity and the answer are read when the check answers, not when the
  // hook was made, so a new render does not change the meaning of a check
  // that is already running.
  const captureRef = useRef(options.capture)
  const onStateRef = useRef(options.onState)
  const statusRef = useRef(status)
  const updateRef = useRef(update)

  useEffect(() => {
    captureRef.current = options.capture
    onStateRef.current = options.onState
    statusRef.current = status
    updateRef.current = update
  })

  // The provider of the tab is told about a session that is alive, when the
  // provider does not have it. One message, and no loop: the provider is
  // asked again only when it has no session.
  const tellProvider = useCallback((state: SessionState) => {
    if (state !== 'authenticated') return
    if (statusRef.current === 'authenticated') return

    const tell = updateRef.current
    if (!tell) return

    try {
      void Promise.resolve(tell()).catch(() => {
        // The provider was not told: the next renewal tries again.
      })
    } catch {
      // The provider was not told: the next renewal tries again.
    }
  }, [])

  // One check at a time: a check that runs beside another one answers for
  // both, and its answer may be the older one.
  const pendingRef = useRef<Promise<SessionState> | null>(null)

  const refresh = useCallback(async (): Promise<SessionState> => {
    const running = pendingRef.current
    if (running) return running

    const checked = captureRef.current?.() ?? NO_IDENTITY

    const answer = refreshSession(sessionUrl).then((state) => {
      onStateRef.current?.(state, checked)
      tellProvider(state)
      return state
    })

    let tracked: Promise<SessionState> | null = null
    tracked = answer.finally(() => {
      if (pendingRef.current === tracked) pendingRef.current = null
    })
    pendingRef.current = tracked

    return tracked
  }, [sessionUrl, tellProvider])

  // The timer of the tab: the cookie of the session lives fifteen minutes,
  // and one call every five minutes keeps it alive for as long as the tab is
  // open, even when nobody touches the screen. Nothing is asked after the
  // tab is closed.
  useEffect(() => {
    if (!enabled) return

    const timer = setInterval(() => {
      void refresh()
    }, SESSION_RENEWAL_INTERVAL_SECONDS * 1000)

    return () => clearInterval(timer)
  }, [enabled, refresh])

  return { refresh }
}

export default useSessionRenewal
