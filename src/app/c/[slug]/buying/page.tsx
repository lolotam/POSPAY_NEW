'use client'

import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { WorkspaceRenderer } from '@/components/workspace/WorkspaceRenderer'
import { useResolvedPermission } from '@/hooks/usePermission'

export default function BuyingWorkspacePage() {
  const canViewSuppliers = useResolvedPermission('managePurchases')
  return (
    <CompanyScopeGuard>
      <WorkspaceRenderer key={String(canViewSuppliers)} workspaceKey="buying" canViewSuppliers={canViewSuppliers} />
    </CompanyScopeGuard>
  )
}
