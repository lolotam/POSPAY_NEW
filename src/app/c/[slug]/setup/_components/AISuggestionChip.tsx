'use client'

import { motion } from 'framer-motion'
import { Sparkles, X } from 'lucide-react'
import { useTranslations } from 'next-intl'

// --- Single-value suggestion chip ---

interface AISuggestionChipProps {
  label: string
  reason?: string
  loading?: boolean
  onApply: () => void
  onDismiss?: () => void
  alreadyApplied?: boolean
}

export function AISuggestionChip({
  label,
  reason,
  loading,
  onApply,
  onDismiss,
  alreadyApplied,
}: AISuggestionChipProps) {
  const t = useTranslations('onboarding')

  if (loading) {
    return (
      <p className="text-xs text-pp-fg-muted mt-1.5 flex items-center gap-1">
        <Sparkles size={12} className="animate-pulse text-pp-primary" />
        {t('ai.chipLoading')}
      </p>
    )
  }

  if (alreadyApplied || !label) return null

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.3, ease: 'easeOut' }}
      className="mt-1.5"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium bg-pp-info-soft text-pp-primary rounded-full border border-pp-primary">
          <Sparkles size={10} className="animate-sparkle" />
          {t('ai.chipSuggests', { label })}
        </span>
        <motion.button
          type="button"
          onClick={onApply}
          whileHover={{ scale: 1.05 }}
          whileTap={{ scale: 0.95 }}
          className="min-h-[44px] xl:min-h-0 inline-flex items-center text-xs text-pp-primary hover:text-pp-info font-medium underline underline-offset-2 transition-colors"
        >
          {t('ai.chipApply')}
        </motion.button>
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label={t('ai.chipDismiss')}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center text-pp-fg-muted hover:text-pp-fg-soft transition-colors"
          >
            <X size={14} />
          </button>
        )}
      </div>
      {reason && (
        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.15 }}
          className="text-xs text-pp-fg-muted mt-1"
        >
          {reason}
        </motion.p>
      )}
    </motion.div>
  )
}

// --- List suggestion banner ---

interface AISuggestionBannerProps {
  items: string[]
  reason?: string
  loading?: boolean
  onApplyAll: () => void
  onDismiss?: () => void
  itemLabel?: string
}

export function AISuggestionBanner({
  items,
  reason,
  loading,
  onApplyAll,
  onDismiss,
  itemLabel = '',
}: AISuggestionBannerProps) {
  const t = useTranslations('onboarding')

  if (loading) {
    return (
      <div className="mb-4 p-3 rounded border border-pp-primary bg-pp-info-soft/50">
        <p className="text-xs text-pp-fg-muted flex items-center gap-1.5">
          <Sparkles size={12} className="animate-pulse text-pp-primary" />
          {t('ai.bannerLoading')}
        </p>
      </div>
    )
  }

  if (!items || items.length === 0) return null

  return (
    <motion.div
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      exit={{ opacity: 0, height: 0 }}
      transition={{ duration: 0.3 }}
      className="mb-4 p-3 rounded border border-pp-primary bg-pp-info-soft/50"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex-1 min-w-0">
          <p className="text-xs font-medium text-pp-primary flex items-center gap-1.5 mb-1.5">
            <Sparkles size={12} className="animate-sparkle" />
            {t('ai.bannerSuggests', { count: items.length, items: itemLabel })}
          </p>
          <p className="text-xs text-pp-fg-soft leading-relaxed">
            {items.join(', ')}
          </p>
          {reason && (
            <p className="text-xs text-pp-fg-muted mt-1 italic">{reason}</p>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <motion.button
            type="button"
            onClick={onApplyAll}
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
            className="min-h-[44px] xl:min-h-0 px-2.5 py-1 text-xs font-medium text-pp-primary bg-pp-info-soft hover:brightness-95 rounded-md transition-colors"
          >
            {t('ai.bannerApplyAll')}
          </motion.button>
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label={t('ai.bannerDismiss')}
              className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-fg-muted hover:text-pp-fg-soft transition-colors"
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>
    </motion.div>
  )
}

// --- Info tip banner ---

interface AISuggestionTipProps {
  tip: string
  loading?: boolean
}

export function AISuggestionTip({ tip, loading }: AISuggestionTipProps) {
  const t = useTranslations('onboarding')

  if (loading) {
    return (
      <div className="mb-4 p-3 rounded border border-pp-primary bg-pp-info-soft/50">
        <p className="text-xs text-pp-fg-muted flex items-center gap-1.5">
          <Sparkles size={12} className="animate-pulse text-pp-primary" />
          {t('ai.tipLoading')}
        </p>
      </div>
    )
  }

  if (!tip) return null

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
      className="mb-4 p-3 rounded border border-pp-primary bg-pp-info-soft/50"
    >
      <p className="text-xs text-pp-primary flex items-start gap-1.5">
        <Sparkles size={12} className="shrink-0 mt-0.5 animate-sparkle" />
        <span>{tip}</span>
      </p>
    </motion.div>
  )
}
