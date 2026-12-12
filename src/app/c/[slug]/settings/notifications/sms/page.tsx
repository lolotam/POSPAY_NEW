'use client'

import { useRouter, useParams } from 'next/navigation'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Card } from '@/components/ui/card'
import { SmsSettingsForm } from '@/components/notifications'

function SmsSettingsPageInner() {
  const t = useTranslations('notificationSettings')
  const router = useRouter()
  const params = useParams()
  const basePath = params.slug ? `/c/${params.slug}` : ''

  return (
    <div className="p-4 sm:p-6 max-w-3xl">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => router.back()}
            aria-label={t('common.back')}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center rounded text-pp-fg-muted hover:text-pp-fg"
          >
            <svg className="w-6 h-6 rtl:-scale-x-100" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
            </svg>
          </button>
          <h1 className="text-2xl font-semibold text-pp-fg">{t('smsSettings.title')}</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href={`${basePath}/settings/notifications/sms-center`}
            className="min-h-[44px] xl:min-h-0 inline-flex items-center px-4 py-2 text-sm border border-pp-border-strong bg-pp-surface text-pp-fg rounded-md hover:bg-pp-surface-2"
          >
            {t('smsSettings.smsCenter')}
          </Link>
          <Link
            href={`${basePath}/settings/notifications/sms-log`}
            className="min-h-[44px] xl:min-h-0 inline-flex items-center px-4 py-2 text-sm border border-pp-border-strong bg-pp-surface text-pp-fg rounded-md hover:bg-pp-surface-2"
          >
            {t('smsSettings.smsLog')}
          </Link>
        </div>
      </div>

      <Card className="p-4 sm:p-6 bg-pp-surface border-pp-border">
        <SmsSettingsForm onSave={() => {}} />
      </Card>
    </div>
  )
}

export default function SmsSettingsPage() {
  return (
    <CompanyScopeGuard>
      <SmsSettingsPageInner />
    </CompanyScopeGuard>
  )
}
