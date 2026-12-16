'use client'

import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { AlertTriangle, AlertCircle, Info, Sparkles, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { SmartWarning } from '@/lib/ai/smart-warnings'

interface SmartWarningBannerProps {
  warnings: SmartWarning[]
  loading?: boolean
  onProceed: () => void
  onCancel: () => void
  proceedText?: string
  cancelText?: string
  processing?: boolean
}

const severityConfig = {
  info: {
    bg: 'bg-pp-info-soft',
    border: 'border-pp-primary',
    icon: Info,
    iconColor: 'text-pp-primary',
    titleColor: 'text-pp-info',
    textColor: 'text-pp-primary',
  },
  warning: {
    bg: 'bg-pp-warning-soft',
    border: 'border-pp-warning',
    icon: AlertCircle,
    iconColor: 'text-pp-warning',
    titleColor: 'text-pp-warning',
    textColor: 'text-pp-warning',
  },
  danger: {
    bg: 'bg-pp-danger-soft',
    border: 'border-pp-danger',
    icon: AlertTriangle,
    iconColor: 'text-pp-danger',
    titleColor: 'text-pp-danger',
    textColor: 'text-pp-danger',
  },
}

export function SmartWarningBanner({
  warnings,
  loading,
  onProceed,
  onCancel,
  proceedText,
  cancelText,
  processing,
}: SmartWarningBannerProps) {
  const t = useTranslations('ui')
  const [acknowledged, setAcknowledged] = useState(false)

  if (loading) {
    return (
      <div className="border border-pp-border rounded p-4 flex items-center gap-2 text-sm text-pp-fg-muted">
        <Loader2 size={16} className="animate-spin" />
        {t('smartWarningBanner.checking')}
      </div>
    )
  }

  if (warnings.length === 0) return null

  const hasDanger = warnings.some(w => w.severity === 'danger')
  const canProceed = !hasDanger || acknowledged

  return (
    <div className="border border-pp-warning rounded overflow-hidden">
      {/* Header */}
      <div className="flex items-center gap-2 px-4 py-2.5 bg-pp-warning-soft border-b border-pp-warning">
        <Sparkles size={16} className="text-pp-warning" />
        <span className="text-sm font-medium text-pp-warning">
          {t('smartWarningBanner.warnings', { count: warnings.length })}
        </span>
      </div>

      {/* Warning list */}
      <div className="divide-y divide-pp-border max-h-60 overflow-y-auto">
        {warnings.map(warning => {
          const config = severityConfig[warning.severity]
          const Icon = config.icon
          return (
            <div key={warning.id} className={`px-4 py-3 ${config.bg}`}>
              <div className="flex items-start gap-2.5">
                <Icon size={16} className={`mt-0.5 flex-shrink-0 ${config.iconColor}`} />
                <div className="min-w-0">
                  <p className={`text-sm font-medium ${config.titleColor}`}>
                    {warning.title}
                  </p>
                  <p className={`text-xs mt-0.5 ${config.textColor}`}>
                    {warning.message}
                  </p>
                </div>
              </div>
            </div>
          )
        })}
      </div>

      {/* Danger acknowledgment */}
      {hasDanger && (
        <div className="px-4 py-2.5 bg-pp-danger-soft border-t border-pp-danger">
          <label className="flex items-center gap-2 min-h-[44px] xl:min-h-0 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={acknowledged}
              onChange={e => setAcknowledged(e.target.checked)}
              className="rounded border-pp-danger text-pp-danger focus:ring-pp-ring"
            />
            <span className="text-pp-danger">
              {t('smartWarningBanner.acknowledge')}
            </span>
          </label>
        </div>
      )}

      {/* Actions */}
      <div className="flex flex-wrap gap-2 justify-end px-4 py-3 border-t border-pp-border bg-pp-surface-2">
        <Button
          type="button"
          variant="outline"
          onClick={onCancel}
          disabled={processing}
          className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm font-medium text-pp-fg-soft bg-pp-surface border-pp-border rounded-md hover:bg-pp-surface-2 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
        >
          {cancelText ?? t('smartWarningBanner.cancel')}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={onProceed}
          disabled={!canProceed || processing}
          className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm font-medium text-pp-warning bg-pp-warning-soft border-pp-warning rounded-md hover:bg-pp-warning-soft disabled:opacity-50 disabled:cursor-not-allowed dark:bg-pp-warning-soft dark:text-pp-warning dark:border-pp-warning dark:hover:bg-pp-warning-soft active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
        >
          {processing ? (
            <span className="flex items-center gap-1.5">
              <Loader2 size={14} className="animate-spin" />
              {t('smartWarningBanner.processing')}
            </span>
          ) : (
            proceedText ?? t('smartWarningBanner.proceed')
          )}
        </Button>
      </div>
    </div>
  )
}
