'use client'

import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { WorkspaceRenderer } from '@/components/workspace/WorkspaceRenderer'

export default function StockWorkspacePage() {
  return (
    <CompanyScopeGuard>
      <WorkspaceRenderer workspaceKey="stock" />
    </CompanyScopeGuard>
  )
}
