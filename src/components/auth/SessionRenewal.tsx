'use client'

import { useSessionRenewal } from '@/hooks/useSessionRenewal'

interface SessionRenewalProps {
  /** The endpoint that renews the cookie of the session (default: /api/auth/session) */
  sessionUrl?: string
}

/**
 * The renewal of the cookie of a tab, without the guard of the session.
 *
 * The guard of the session ends the session when the server says that there
 * is no session, and it does not sit on every page: the page of a company
 * that is locked keeps the session of the tab alive without a guard, so a
 * user that waits on that page does not lose the session.
 */
export function SessionRenewal({ sessionUrl = '/api/auth/session' }: SessionRenewalProps) {
  useSessionRenewal({ sessionUrl })

  return null
}

export default SessionRenewal
