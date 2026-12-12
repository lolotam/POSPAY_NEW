'use client'

import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Card } from '@/components/ui/card'
import { Mail, CheckCircle } from 'lucide-react'
import { PLATFORM_DOMAIN } from '@/lib/config/contact'

export default function EmailSettingsPage() {
  const t = useTranslations('notificationSettings')
  const router = useRouter()

  return (
    <div className="p-4 sm:p-6 space-y-6">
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
        <div>
          <h1 className="text-2xl font-semibold text-pp-fg">{t('email.title')}</h1>
          <p className="text-pp-fg-muted">{t('email.subtitle')}</p>
        </div>
      </div>

      <Card className="p-4 sm:p-6 bg-pp-surface border-pp-border">
        <div className="flex items-start gap-4">
          <div className="flex-shrink-0 w-10 h-10 rounded bg-pp-success-soft flex items-center justify-center">
            <CheckCircle className="w-5 h-5 text-pp-success" aria-hidden="true" />
          </div>
          <div>
            <h3 className="font-semibold text-pp-fg">{t('email.activeTitle')}</h3>
            <p className="text-sm text-pp-fg-soft mt-1">
              {t('email.activeBody')}
            </p>
          </div>
        </div>
      </Card>

      <Card className="p-4 sm:p-6 space-y-4 bg-pp-surface border-pp-border">
        <h3 className="font-medium text-pp-fg">{t('email.howItWorks')}</h3>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-4 bg-pp-surface-2 rounded">
            <div className="flex items-center gap-2 mb-2">
              <Mail className="w-4 h-4 text-pp-info" aria-hidden="true" />
              <h4 className="font-medium text-sm text-pp-fg">{t('email.fromAddress')}</h4>
            </div>
            <p className="text-xs text-pp-fg-soft">
              {t('email.fromAddressLead')}{' '}
              <strong className="text-pp-fg"><bdi dir="ltr">{`your-company@${PLATFORM_DOMAIN}`}</bdi></strong>{' '}
              {t('email.fromAddressTrail')}
            </p>
          </div>

          <div className="p-4 bg-pp-surface-2 rounded">
            <div className="flex items-center gap-2 mb-2">
              <Mail className="w-4 h-4 text-pp-info" aria-hidden="true" />
              <h4 className="font-medium text-sm text-pp-fg">{t('email.replyTo')}</h4>
            </div>
            <p className="text-xs text-pp-fg-soft">
              {t('email.replyToBody')}
            </p>
          </div>

          <div className="p-4 bg-pp-surface-2 rounded">
            <div className="flex items-center gap-2 mb-2">
              <Mail className="w-4 h-4 text-pp-info" aria-hidden="true" />
              <h4 className="font-medium text-sm text-pp-fg">{t('email.autoTriggers')}</h4>
            </div>
            <p className="text-xs text-pp-fg-soft">
              {t('email.autoTriggersBody')}
            </p>
          </div>
        </div>
      </Card>
    </div>
  )
}
