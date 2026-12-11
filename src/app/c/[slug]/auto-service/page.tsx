'use client'

import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { WorkspaceRenderer } from '@/components/workspace/WorkspaceRenderer'

export default function AutoServiceWorkspacePage() {
  return (
    <CompanyScopeGuard>
      <WorkspaceRenderer workspaceKey="auto-service" />
    </CompanyScopeGuard>
  )
}
