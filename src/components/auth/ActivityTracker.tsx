'use client'

import { useEffect, useRef, useCallback } from 'react'
import { signOut, useSession } from 'next-auth/react'
import { broadcastAuthEvent, type AuthScope } from '@/lib/auth/events'
import {
  identityOfSession,
  isSameIdentity,
  resolveUnauthorized,
} from '@/lib/auth/session-refresh'

const HEARTBEAT_INTERVAL = 5 * 60 * 1000 // 5 minutes — how often to send heartbeat when active
const INACTIVITY_CHECK_INTERVAL = 60 * 1000 // 1 minute — how often to check local inactivity
const INACTIVITY_LIMIT = 3 * 60 * 60 * 1000 // 3 hours

interface ActivityTrackerProps {
  /** Heartbeat endpoint URL (default: /api/auth/heartbeat) */
  heartbeatUrl?: string
  /** Validate endpoint URL (default: /api/auth/validate) */
  validateUrl?: string
  /** Session endpoint URL, the one that renews the cookie (default: by scope) */
  sessionUrl?: string
  /** Auth scope for event broadcasting (default: 'company') */
  scope?: AuthScope
  /** Tenant slug for company-scoped logout redirect */
  tenantSlug?: string
}

/**
 * Tracks user activity and sends periodic heartbeats to the server.
 * If the user is inactive for 3+ hours (across all devices), the session is ended.
 */
export function ActivityTracker({
  heartbeatUrl = '/api/auth/heartbeat',
  validateUrl = '/api/auth/validate',
  sessionUrl,
  scope = 'company',
  tenantSlug,
}: ActivityTrackerProps) {
  const lastActivityRef = useRef(0)
  const lastHeartbeatRef = useRef(0)

  // The session as it is now. A heartbeat that answers late is judged
  // against the session of this moment, and not against the session it
  // started with: a check that answers about a session that is not here any
  // more does not end the session of the user that is here.
  const { data: session } = useSession()
  const sessionRef = useRef(session)
  useEffect(() => {
    sessionRef.current = session
  }, [session])

  // Determine the correct login URL based on scope. A session the server ended
  // is not an explicit logout: the login page of the company is told why, so it
  // never opens a new company session from the account session by itself.
  const loginUrl = scope === 'company' && tenantSlug
    ? `/c/${tenantSlug}/login?reason=revoked`
    : '/login'

  // The endpoint that renews the cookie of the session, and reads whether the
  // session is still there.
  const sessionEndpoint = sessionUrl ?? (scope === 'account'
    ? '/api/account-auth/session'
    : '/api/auth/session')

  const sendHeartbeat = useCallback(async () => {
    try {
      const res = await fetch(heartbeatUrl, {
        method: 'POST',
        credentials: 'include',
      })
      if (res.status !== 401) return

      // A 401 does not always mean the session is over: the cookie may have
      // expired between two renewals. The session is asked once more —
      // that call renews the cookie — and the heartbeat is tried once more.
      // The session of the user ends only when the server says there is no
      // session, or when the heartbeat answers 401 again after a renewal
      // that worked.
      const checked = identityOfSession(sessionRef.current)
      const sessionIsOver = await resolveUnauthorized(
        () => fetch(heartbeatUrl, { method: 'POST', credentials: 'include' }),
        sessionEndpoint
      )
      if (sessionIsOver && isSameIdentity(checked, identityOfSession(sessionRef.current))) {
        broadcastAuthEvent('logout', scope)
        signOut({ callbackUrl: loginUrl, redirect: true })
      }
    } catch {
      // Network error — ignore, will retry next interval
    }
  }, [heartbeatUrl, sessionEndpoint, scope, loginUrl])

  // Record user activity
  const handleActivity = useCallback(() => {
    const now = Date.now()
    lastActivityRef.current = now

    // Send heartbeat if enough time has passed since last one
    if (now - lastHeartbeatRef.current >= HEARTBEAT_INTERVAL) {
      lastHeartbeatRef.current = now
      sendHeartbeat()
    }
  }, [sendHeartbeat])

  useEffect(() => {
    // Initialize refs on mount
    const now = Date.now()
    lastActivityRef.current = now
    lastHeartbeatRef.current = now

    // Send initial heartbeat on mount
    sendHeartbeat()

    // Listen for user activity events
    const events = ['mousemove', 'keydown', 'click', 'scroll', 'touchstart'] as const
    events.forEach(event => {
      window.addEventListener(event, handleActivity, { passive: true })
    })

    // Periodic inactivity check
    const checkInterval = setInterval(async () => {
      const elapsed = Date.now() - lastActivityRef.current
      if (elapsed >= INACTIVITY_LIMIT) {
        try {
          const res = await fetch(validateUrl, {
            credentials: 'include',
          })
          if (res.status !== 401) return

          // The same rule as the heartbeat: the session is asked once more,
          // and the validation is tried once more.
          const checked = identityOfSession(sessionRef.current)
          const sessionIsOver = await resolveUnauthorized(
            () => fetch(validateUrl, { credentials: 'include' }),
            sessionEndpoint
          )
          if (sessionIsOver && isSameIdentity(checked, identityOfSession(sessionRef.current))) {
            broadcastAuthEvent('logout', scope)
            signOut({ callbackUrl: loginUrl, redirect: true })
          }
        } catch {
          // Network error — keep session, will retry next interval
        }
      }
    }, INACTIVITY_CHECK_INTERVAL)

    return () => {
      events.forEach(event => {
        window.removeEventListener(event, handleActivity)
      })
      clearInterval(checkInterval)
    }
  }, [handleActivity, sendHeartbeat, validateUrl, sessionEndpoint, scope, loginUrl])

  return null
}
