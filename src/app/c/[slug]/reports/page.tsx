'use client'

import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { WorkspaceRenderer } from '@/components/workspace/WorkspaceRenderer'

export default function ReportsWorkspacePage() {
  return (
    <CompanyScopeGuard>
      <WorkspaceRenderer workspaceKey="reports" />
    </CompanyScopeGuard>
  )
}
