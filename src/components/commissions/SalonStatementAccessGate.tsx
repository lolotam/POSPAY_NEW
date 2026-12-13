'use client'

import type { ReactNode } from 'react'
import { useEffectivePermissions } from '@/hooks/useEffectivePermissions'
import type { Permission } from '@/lib/auth/roles'
import {
  SalonStatementDeniedPanel,
  type SalonStatementSurface,
} from '@/components/commissions/SalonStatementDeniedPanel'

// Station 4.6: the permission gate of the two destinations of the station. The
// API refuses the screen anyway; the gate keeps a person without the
// permission from mounting a screen whose first call would be refused, and it
// fails closed while the effective permissions are unknown or stale.

const SURFACE_PERMISSION: Record<SalonStatementSurface, Permission> = {
  management: 'manageCommissions',
  settlement: 'manageAccounting',
}

export interface SalonStatementAccessGateProps {
  surface: SalonStatementSurface
  children: ReactNode
}

export function SalonStatementAccessGate({
  surface,
  children,
}: SalonStatementAccessGateProps) {
  const { permissions, loading, hasPermission, stale } = useEffectivePermissions()

  // Unknown or stale permissions: nothing is rendered rather than a screen
  // that may be refused, and never a refusal the person did not earn.
  if (loading || stale || !permissions) return null
  if (hasPermission(SURFACE_PERMISSION[surface])) return <>{children}</>

  return (
    <main className="p-4 sm:p-6">
      <SalonStatementDeniedPanel surface={surface} />
    </main>
  )
}
