'use client'

import { Fragment, useLayoutEffect, useRef, type ReactNode } from 'react'
import { useSession } from 'next-auth/react'
import { CommissionAccessDenied } from '@/components/commissions/access-denied'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useEffectivePermissions } from '@/hooks/useEffectivePermissions'

export function CommissionManageAccess({ children }: { children: ReactNode }) {
  const { data: session, status } = useSession()
  const { tenantId, tenantSlug } = useCompany()
  const { permissions, loading, hasPermission, stale, failed } = useEffectivePermissions()
  const user = session?.user

  if (status !== 'authenticated' || !user?.id || loading || stale || failed || !permissions) return null
  if (user.tenantId && user.tenantId !== tenantId) return null
  if (!hasPermission('manageCommissions')) return <CommissionAccessDenied tenantSlug={tenantSlug} />

  const identity = JSON.stringify([
    tenantId, tenantSlug, user.tenantId, user.id, user.accountId, user.role, user.customRoleId, user.sessionVersion,
  ])
  return <Fragment key={identity}>{children}</Fragment>
}

export function useCommissionViewActive() {
  const active = useRef(false)
  useLayoutEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  return active
}
