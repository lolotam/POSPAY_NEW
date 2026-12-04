'use client'

import { useRouter } from 'next/navigation'
import { Card } from '@/components/ui/card'
import { Mail, CheckCircle } from 'lucide-react'
import { PLATFORM_DOMAIN } from '@/lib/config/contact'

export default function EmailSettingsPage() {
  const router = useRouter()

  return (
    <div className="p-4 sm:p-6 space-y-6">
      <div className="flex items-center gap-4">
        <button
          type="button"
          onClick={() => router.back()}
          aria-label="Go back"
          className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center rounded text-pp-fg-muted hover:text-pp-fg"
        >
          <svg className="w-6 h-6 rtl:-scale-x-100" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
          </svg>
        </button>
        <div>
          <h1 className="text-2xl font-semibold text-pp-fg">Email Notifications</h1>
          <p className="text-pp-fg-muted">Email notifications are handled automatically by the platform</p>
        </div>
      </div>

      <Card className="p-4 sm:p-6 bg-pp-surface border-pp-border">
        <div className="flex items-start gap-4">
          <div className="flex-shrink-0 w-10 h-10 rounded bg-pp-success-soft flex items-center justify-center">
            <CheckCircle className="w-5 h-5 text-pp-success" aria-hidden="true" />
          </div>
          <div>
            <h3 className="font-semibold text-pp-fg">Platform Email is Active</h3>
            <p className="text-sm text-pp-fg-soft mt-1">
              All notification emails are sent automatically from your company address. No configuration is needed.
            </p>
          </div>
        </div>
      </Card>

      <Card className="p-4 sm:p-6 space-y-4 bg-pp-surface border-pp-border">
        <h3 className="font-medium text-pp-fg">How it works</h3>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-4 bg-pp-surface-2 rounded">
            <div className="flex items-center gap-2 mb-2">
              <Mail className="w-4 h-4 text-pp-info" aria-hidden="true" />
              <h4 className="font-medium text-sm text-pp-fg">From Address</h4>
            </div>
            <p className="text-xs text-pp-fg-soft">
              Emails are sent from <strong className="text-pp-fg"><bdi dir="ltr">{`your-company@${PLATFORM_DOMAIN}`}</bdi></strong> using your company slug.
            </p>
          </div>

          <div className="p-4 bg-pp-surface-2 rounded">
            <div className="flex items-center gap-2 mb-2">
              <Mail className="w-4 h-4 text-pp-info" aria-hidden="true" />
              <h4 className="font-medium text-sm text-pp-fg">Reply-To</h4>
            </div>
            <p className="text-xs text-pp-fg-soft">
              Customer replies go to your company email address registered in your profile.
            </p>
          </div>

          <div className="p-4 bg-pp-surface-2 rounded">
            <div className="flex items-center gap-2 mb-2">
              <Mail className="w-4 h-4 text-pp-info" aria-hidden="true" />
              <h4 className="font-medium text-sm text-pp-fg">Auto-Triggers</h4>
            </div>
            <p className="text-xs text-pp-fg-soft">
              Set up notification templates to automatically email customers on events like appointments or work orders.
            </p>
          </div>
        </div>
      </Card>
    </div>
  )
}
