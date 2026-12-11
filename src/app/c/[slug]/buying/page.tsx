'use client'

import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { WorkspaceRenderer } from '@/components/workspace/WorkspaceRenderer'

export default function BuyingWorkspacePage() {
  return (
    <CompanyScopeGuard>
      <WorkspaceRenderer workspaceKey="buying" />
    </CompanyScopeGuard>
  )
}
