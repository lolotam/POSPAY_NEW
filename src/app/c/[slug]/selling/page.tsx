'use client'

import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { WorkspaceRenderer } from '@/components/workspace/WorkspaceRenderer'

export default function SellingWorkspacePage() {
  return (
    <CompanyScopeGuard>
      <WorkspaceRenderer workspaceKey="selling" />
    </CompanyScopeGuard>
  )
}
