'use client'

import { useSession, signOut } from 'next-auth/react'
import { useEffect, useState, useCallback, useRef } from 'react'
import { useAuthSync } from '@/hooks/useAuthSync'
import { useSessionRenewal } from '@/hooks/useSessionRenewal'
import { broadcastAuthEvent, type AuthScope } from '@/lib/auth/events'
import {
  identityOfSession,
  isSameIdentity,
  resolveUnauthorized,
  type SessionIdentity,
} from '@/lib/auth/session-refresh'

interface SessionValidatorProps {
  children: React.ReactNode
  /** Endpoint URL for session validation (default: /api/auth/validate) */
  validateUrl?: string
  /** Auth scope for cross-tab sync (default: 'company') */
  scope?: AuthScope
  /** Tenant slug for company-scoped logout redirect */
  tenantSlug?: string
}

/**
 * Client-side session validator that redirects to login if session is invalid.
 * Makes an API call to verify the session is still valid in the database.
 * Also handles cross-tab logout detection via useAuthSync.
 *
 * The renewal of the cookie belongs to one path: the timer of the tab, and
 * the check when the tab comes back to the front. The provider of the layouts
 * does not poll the session endpoint any more, because a poll that fails
 * turns a live session into a session that is not there.
 *
 * This guard reads the session, and it ends it when the server says that
 * there is no session. The provider saying so is not enough: the provider
 * cannot tell a session that is over from a server that did not answer.
 */
export function SessionValidator({
  children,
  validateUrl = '/api/auth/validate',
  scope = 'company',
  tenantSlug,
}: SessionValidatorProps) {
  const { data: session, status } = useSession()
  const [isValidating, setIsValidating] = useState(true)
  const [isValid, setIsValid] = useState(true)
  const [ended, setEnded] = useState(false)
  const endedRef = useRef(false)

  // The session as it is now. A check that answers late is judged against
  // the session of this moment, and not against the session it started with.
  const sessionRef = useRef(session)
  useEffect(() => {
    sessionRef.current = session
  }, [session])

  // The endpoint that renews the cookie of the session, and reads whether the
  // session is still there.
  const sessionUrl = scope === 'account'
    ? '/api/account-auth/session'
    : '/api/auth/session'

  // Determine the correct login URL based on scope. A session the server ended
  // is not an explicit logout: the login page of the company is told why, so it
  // never opens a new company session from the account session by itself.
  const loginUrl = scope === 'company' && tenantSlug
    ? `/c/${tenantSlug}/login?reason=revoked`
    : '/login'

  // The end of the session: the protected content goes away, the other tabs
  // hear about it, and the user is sent to the login page. One end per tab.
  const endSession = useCallback((url: string) => {
    if (endedRef.current) return
    endedRef.current = true
    setEnded(true)
    setIsValid(false)
    setIsValidating(false)
    broadcastAuthEvent('logout', scope)
    signOut({ callbackUrl: url, redirect: true })
  }, [scope])

  // The decision to end the session belongs to the session that was checked:
  // a check that answers after the user or the company changed decides about
  // a session that is not here any more.
  const endIfTheSameSession = useCallback((checked: SessionIdentity) => {
    if (!isSameIdentity(checked, identityOfSession(sessionRef.current))) return
    endSession(loginUrl)
  }, [endSession, loginUrl])

  // The one path of the tab: the timer of five minutes, and the check when
  // the tab comes back to the front.
  const { refresh } = useSessionRenewal({
    sessionUrl,
    // The renewal stops with the session: a tab that has no session does
    // not keep asking about it.
    enabled: !ended,
    capture: () => identityOfSession(sessionRef.current),
    onState: (state, checked) => {
      // Only an answer that says there is no session ends the session. A
      // server that did not answer says nothing about it.
      if (state !== 'unauthenticated') return
      endIfTheSameSession(checked)
    },
  })

  // Cross-tab auth sync - redirect to /login if logged out from another tab.
  // The check of the tab belongs to the renewal above, so the answer of the
  // check is the answer of that one, and the session ends once.
  useAuthSync({
    pageType: 'protected',
    scope,
    sessionUrl,
    check: refresh,
  })

  useEffect(() => {
    async function validateSession() {
      if (status === 'loading') return

      // The provider says there is no session, or it says a session whose
      // user has no id: the answer of a company session that was invalidated
      // carries a user with an empty id. Neither of them is enough to end
      // the session, because the provider cannot tell a session that is over
      // from a server that did not answer: a 502 or a broken network becomes
      // a session that is not there. The server is asked, and only an answer
      // that says there is no session ends it.
      if (
        status === 'unauthenticated' ||
        (status === 'authenticated' && session?.user && !session.user.id)
      ) {
        await refresh()

        if (!endedRef.current) {
          setIsValid(true)
          setIsValidating(false)
        }
        return
      }

      // Make API call to verify session is valid in database
      try {
        const res = await fetch(validateUrl, {
          method: 'GET',
          credentials: 'include',
        })

        if (res.status === 401) {
          // A 401 does not always mean the session is over: the cookie may
          // have expired between two renewals. The session is asked once
          // more — that call renews the cookie — and the validation is
          // tried once more. The session of the user ends only when the
          // server says there is no session, or when the validation answers
          // 401 again after that one retry.
          const checked = identityOfSession(sessionRef.current)
          const sessionIsOver = await resolveUnauthorized(
            () => fetch(validateUrl, { method: 'GET', credentials: 'include' }),
            sessionUrl,
            refresh
          )
          if (sessionIsOver) {
            endIfTheSameSession(checked)
            return
          }
        }

        if (!endedRef.current) setIsValid(true)
      } catch {
        // Network error - assume valid for now
        if (!endedRef.current) setIsValid(true)
      } finally {
        setIsValidating(false)
      }
    }

    validateSession()
  }, [
    session,
    status,
    validateUrl,
    sessionUrl,
    scope,
    tenantSlug,
    refresh,
    endIfTheSameSession,
  ])

  // Show nothing while validating
  if (isValidating || !isValid) {
    return null
  }

  return <>{children}</>
}
