'use client'

import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { NotificationLogTable } from '@/components/notifications'
import { ListPageLayout } from '@/components/layout/ListPageLayout'

export default function NotificationLogsPage() {
  return (
    <CompanyScopeGuard>
      <ListPageLayout
        module="Settings"
        moduleHref="/settings"
        title="Message Logs"
      >
        <div className="p-4">
          <NotificationLogTable />
        </div>
      </ListPageLayout>
    </CompanyScopeGuard>
  )
}
