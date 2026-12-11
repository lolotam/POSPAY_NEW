'use client'

import type { ReactNode } from 'react'
import { useMyScope } from '@/hooks/useMyScope'
import { CompanyOnlyScreen } from '@/components/pospay/CompanyOnlyScreen'

export interface CompanyScopeGuardProps {
  children: ReactNode
}

/**
 * The wrapper of a company-only screen (station 1.9c, part C, R-C4, R-C6).
 *
 * The guard reads the scope of the caller and renders the page only for a
 * company person. A branch-limited person gets <CompanyOnlyScreen />; the page
 * is never mounted, so its first effect — and the refused API call it makes —
 * never runs. While the scope is unknown nothing is rendered: the guard fails
 * closed, and the answer is read again on the next navigation or when the tab
 * takes the focus again.
 *
 * Hiding and guarding are UX only: the 403 of the API stays the guard.
 */
export function CompanyScopeGuard({ children }: CompanyScopeGuardProps) {
  const { scope, loading } = useMyScope()

  if (loading) return null
  if (scope?.mode === 'company') return <>{children}</>
  if (scope?.mode === 'scoped') return <CompanyOnlyScreen />

  // The scope could not be read: render nothing rather than a page that may
  // be refused.
  return null
}
