'use client'

import { useEffect, useCallback, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { parseAuthEvent, hasSessionFlag, type AuthScope } from '@/lib/auth/events'
import { refreshSession, type SessionState } from '@/lib/auth/session-refresh'

interface UseAuthSyncOptions {
  /**
   * Type of page this hook is used on
   * - 'auth': Login, register, home pages (redirect to /account on login)
   * - 'protected': Dashboard, account pages (redirect to /login on logout/expiry)
   */
  pageType: 'auth' | 'protected'

  /**
   * Auth scope to listen for
   */
  scope: AuthScope

  /**
   * Session endpoint URL for checking session validity
   */
  sessionUrl?: string

  /**
   * The check of the tab, when the owner of the session has one.
   *
   * The owner of the session keeps one check at a time, and the timer of the
   * tab, and the answer of the check belongs to it: the check of this hook is
   * then that one check, and the hook does not decide what to do with the
   * answer.
   */
  check?: () => Promise<SessionState>

  /**
   * Whether the hook is enabled (default: true)
   */
  enabled?: boolean
}

/**
 * Hook for cross-tab authentication synchronization
 *
 * On auth pages: Detects login from another tab and redirects to /account
 * On protected pages: Detects logout/session expiry and redirects to /login
 *
 * The session endpoint answers with a state, and not with a yes or a no: a
 * session whose user has no id is not a session (the answer of a company
 * session that was invalidated carries a user with an empty id), and a server
 * that did not answer says nothing at all. The user leaves the application
 * only when the server says that there is no session.
 */
export function useAuthSync(options: UseAuthSyncOptions): void {
  const {
    pageType,
    scope,
    sessionUrl = '/api/auth/session',
    check,
    enabled = true,
  } = options
  const router = useRouter()
  const pendingRef = useRef<Promise<SessionState> | null>(null)
  const leavingRef = useRef<string | null>(null)

  // Check session validity via API
  //
  // The check renews the cookie of the session as it reads it: the session
  // endpoint is the only call that signs that cookie again.
  //
  // One check at a time: a check that runs beside another one answers for
  // both, and its answer may be the older one. The second caller waits for
  // the answer of the first one, and reads the same answer — the tab that
  // comes back to the front fires a focus and a visibility at the same time.
  const checkSession = useCallback(async (): Promise<SessionState> => {
    // The owner of the session has a check of its own: it keeps one check at
    // a time, and the timer of the tab, and it decides what to do with the
    // answer.
    if (check) return check()

    if (pendingRef.current) return pendingRef.current

    const pending = refreshSession(sessionUrl).finally(() => {
      if (pendingRef.current === pending) pendingRef.current = null
    })
    pendingRef.current = pending

    return pending
  }, [check, sessionUrl])

  // The tab leaves the application once: a second answer of the same kind
  // does not send the user away twice.
  const leave = useCallback((url: string) => {
    if (leavingRef.current === url) return
    leavingRef.current = url
    router.push(url)
  }, [router])

  // Handle redirect based on page type and session status
  const handleAuthChange = useCallback(async (eventType?: 'login' | 'logout') => {
    if (pageType === 'auth') {
      // On auth pages, redirect to /account if logged in
      if (eventType === 'login' || hasSessionFlag(scope)) {
        const state = await checkSession()
        if (state === 'authenticated') {
          leave('/account')
        }
      }
    } else {
      // On protected pages, the check runs on every return of the tab: it
      // renews the cookie of the session, so a tab that comes back from a
      // print dialog keeps its session.
      //
      // The user leaves the application only when the server answers that
      // there is no session. A server that answers 5xx while it restarts, a
      // network that breaks, or an answer that cannot be read say nothing
      // about the session — the user stays where they are, and the next
      // check answers for itself.
      const state = await checkSession()

      // The owner of the session decides what to do with the answer when it
      // has a check of its own: the session ends once, and the tab that owns
      // it knows the page of the login of its own scope.
      if (state === 'unauthenticated' && !check) {
        leave('/login')
      }
    }
  }, [pageType, scope, checkSession, leave, check])

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return

    // Handle storage events (cross-tab communication)
    const handleStorageEvent = (event: StorageEvent) => {
      const authEvent = parseAuthEvent(event, scope)
      if (!authEvent) return

      handleAuthChange(authEvent.type)
    }

    // Handle visibility change (tab becomes visible)
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        handleAuthChange()
      }
    }

    // Handle window focus
    const handleFocus = () => {
      handleAuthChange()
    }

    // Add event listeners
    window.addEventListener('storage', handleStorageEvent)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    window.addEventListener('focus', handleFocus)

    // Initial check for auth pages (in case user is already logged in)
    if (pageType === 'auth') {
      handleAuthChange()
    }

    return () => {
      window.removeEventListener('storage', handleStorageEvent)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      window.removeEventListener('focus', handleFocus)
    }
  }, [enabled, handleAuthChange, pageType, scope])
}

export default useAuthSync
