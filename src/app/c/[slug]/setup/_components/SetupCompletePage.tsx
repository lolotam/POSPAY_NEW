'use client'

import { CheckCircle, ArrowRight, Building2, Sparkles } from 'lucide-react'
import { useTranslations } from 'next-intl'

interface SetupCompletePageProps {
  slug: string
}

export function SetupCompletePage({ slug }: SetupCompletePageProps) {
  const t = useTranslations('onboarding')

  return (
    <div className="min-h-dvh flex items-center justify-center bg-gradient-to-br from-pp-surface-2 via-pp-surface to-pp-success-soft p-4">
      <div className="text-center max-w-md">
        {/* Success Icon */}
        <div className="relative mx-auto mb-8 w-24 h-24">
          <div className="absolute inset-0 bg-pp-success-soft rounded-3xl rotate-6" />
          <div className="relative w-24 h-24 bg-pp-success-soft rounded-3xl flex items-center justify-center shadow-pp-lg">
            <CheckCircle size={44} className="text-pp-success" />
          </div>
          <div className="absolute -top-1 -end-1 w-6 h-6 bg-pp-warning rounded-lg flex items-center justify-center shadow-pp-sm">
            <Sparkles size={12} className="text-pp-primary-fg" />
          </div>
        </div>

        <h1 className="text-2xl font-bold text-pp-fg mb-2 tracking-tight">
          {t('complete.title')}
        </h1>
        <p className="text-sm text-pp-fg-muted mb-8 leading-relaxed whitespace-pre-line">
          {t('complete.description')}
        </p>

        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <a
            href={`/c/${slug}/dashboard`}
            className="inline-flex items-center justify-center min-h-[44px] xl:min-h-0 gap-2 px-6 py-3 bg-pp-primary text-pp-primary-fg rounded-xl hover:bg-pp-primary-hover transition-all duration-200 font-semibold text-sm shadow-pp-sm"
          >
            {t('complete.dashboard')}
            <ArrowRight size={16} className="rtl:-scale-x-100" />
          </a>
          <a
            href="/account/companies"
            className="inline-flex items-center justify-center min-h-[44px] xl:min-h-0 gap-2 px-6 py-3 border border-pp-border text-pp-fg-soft rounded-xl hover:bg-pp-surface-2 hover:border-pp-border-strong transition-all duration-200 font-medium text-sm"
          >
            <Building2 size={16} />
            {t('complete.allCompanies')}
          </a>
        </div>
      </div>
    </div>
  )
}
