'use client'

import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { useTranslations } from 'next-intl'
import { NotificationLogTable } from '@/components/notifications'
import { ListPageLayout } from '@/components/layout/ListPageLayout'

export default function NotificationLogsPage() {
  const t = useTranslations('notificationSettings')
  const tNav = useTranslations('nav')

  return (
    <CompanyScopeGuard>
      <ListPageLayout
        module={tNav('settings')}
        moduleHref="/settings"
        title={t('logs.title')}
      >
        <div className="p-4">
          <NotificationLogTable />
        </div>
      </ListPageLayout>
    </CompanyScopeGuard>
  )
}
