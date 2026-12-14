'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import {
  Sparkles, TrendingUp, TrendingDown, Minus,
  AlertTriangle, Lightbulb, BarChart3, Info,
  RefreshCw, Loader2,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useFormatting } from '@/hooks/useFormatting'

/**
 * The sentence of the answer of a server that is older than the code.
 *
 * A tenant whose answer comes from a server that does not know the code yet
 * still has to read the sentence of the server, and only that one. It is
 * kept for the time of a mixed deployment, and the state of the answer is
 * read from the code the moment the server sends it (2.7-gap review round 1).
 */
const LEGACY_DISABLED_MESSAGE =
  'AI features are not enabled for this company. An admin can enable AI in Settings.'

interface Insight {
  title: string
  description: string
  type: 'trend' | 'alert' | 'opportunity' | 'info'
  trend?: 'up' | 'down' | 'stable'
}

interface InsightsData {
  enabled: boolean
  insights: Insight[]
  metrics?: {
    todaySales: number
    todayCount: number
    weekSales: number
    monthSales: number
    lowStockCount: number
    pendingOrders: number
  }
  generatedAt?: string
  /**
   * The sentence of the server. It stays in the answer for the callers that
   * read it, but the screen never shows it: the state of the answer is read
   * from `code` (2.7-gap item 3).
   */
  message?: string
  /** The state of the answer, as a code the screen can act on. */
  code?: string
}

const typeIcons = {
  trend: BarChart3,
  alert: AlertTriangle,
  opportunity: Lightbulb,
  info: Info,
}

const typeColors = {
  trend: 'text-pp-info bg-pp-info-soft',
  alert: 'text-pp-warning bg-pp-warning-soft',
  opportunity: 'text-pp-success bg-pp-success-soft',
  info: 'text-pp-fg-muted bg-pp-surface-2',
}

const trendIcons = {
  up: TrendingUp,
  down: TrendingDown,
  stable: Minus,
}

export function AIInsightsWidget() {
  const t = useTranslations('workspace.dashboard.insights')
  const { formatWallTime } = useFormatting()
  const [data, setData] = useState<InsightsData | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)

  // Only the latest read may fill the card: an answer of an earlier language
  // (or an earlier refresh) that arrives late is dropped.
  const latestRead = useRef(0)
  const fetchInsights = useCallback(async (isRefresh = false) => {
    const read = ++latestRead.current
    if (isRefresh) setRefreshing(true)
    try {
      const res = await fetch('/api/ai/insights')
      if (read !== latestRead.current) return
      if (res.ok) {
        const result = await res.json()
        if (read !== latestRead.current) return
        setData(result)
      }
    } catch {
      // Silently fail
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  // A change of language refreshes the page without remounting the card, so
  // the insights are read again in the new language.
  const locale = useLocale()
  useEffect(() => {
    fetchInsights()
  }, [fetchInsights, locale])

  if (loading) {
    return (
      <div className="bg-pp-surface rounded-pp-lg border border-pp-border p-4 min-w-0">
        <div className="flex items-center gap-2 mb-3">
          <Sparkles size={18} className="text-pp-accent" />
          <h3 className="font-semibold text-pp-fg">{t('title')}</h3>
        </div>
        <div className="flex items-center justify-center py-6">
          <Loader2 size={20} className="animate-spin text-pp-accent" />
          <span className="ms-2 text-sm text-pp-fg-muted">{t('analyzing')}</span>
        </div>
      </div>
    )
  }

  if (!data || !data.enabled) {
    return (
      <div className="bg-pp-surface rounded-pp-lg border border-pp-border p-4 min-w-0">
        <div className="flex items-center gap-2 mb-3">
          <Sparkles size={18} className="text-pp-fg-muted" />
          <h3 className="font-semibold text-pp-fg">{t('title')}</h3>
        </div>
        <p className="text-sm text-pp-fg-muted">
          {/* The state comes from the code of the answer, never from its sentence. */}
          {data?.code === 'AI_DISABLED' || data?.message === LEGACY_DISABLED_MESSAGE
            ? t('disabled')
            : t('unconfigured')}
        </p>
      </div>
    )
  }

  return (
    <div className="bg-pp-surface rounded-pp-lg border border-pp-border p-4 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles size={18} className="text-pp-accent shrink-0" />
          <h3 className="font-semibold text-pp-fg">{t('title')}</h3>
          <span className="text-[10px] bg-pp-accent-soft text-pp-accent-soft-fg px-1.5 py-0.5 rounded-full font-medium">
            {t('badge')}
          </span>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={() => fetchInsights(true)}
          disabled={refreshing}
          className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 text-pp-fg-muted focus-visible:ring-offset-pp-surface rounded-pp-md"
          title={t('refresh')}
          aria-label={t('refresh')}
        >
          <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
        </Button>
      </div>

      {data.insights.length === 0 ? (
        <p className="text-sm text-pp-fg-muted py-4 text-center">
          {t('empty')}
        </p>
      ) : (
        <div className="space-y-2.5">
          {data.insights.map((insight, i) => {
            const TypeIcon = typeIcons[insight.type] || Info
            const TrendIcon = insight.trend ? trendIcons[insight.trend] : null
            const colorClass = typeColors[insight.type] || typeColors.info

            return (
              <div
                key={i}
                className="flex items-start gap-2.5 p-2.5 rounded-pp-md hover:bg-pp-surface-2 transition-colors"
              >
                <div className={`p-1.5 rounded-pp-md flex-shrink-0 ${colorClass}`}>
                  <TypeIcon size={14} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5">
                    {/* The text comes from the AI: auto keeps a sentence in the
                        other script readable inside the page's direction. */}
                    <span dir="auto" className="min-w-0 text-sm font-medium text-pp-fg wrap-anywhere">
                      {insight.title}
                    </span>
                    {TrendIcon && (
                      <TrendIcon
                        size={14}
                        className={`shrink-0 ${
                          insight.trend === 'up' ? 'text-pp-success' :
                          insight.trend === 'down' ? 'text-pp-danger' :
                          'text-pp-fg-muted'
                        }`}
                      />
                    )}
                  </div>
                  <p dir="auto" className="text-xs text-pp-fg-muted mt-0.5 leading-relaxed wrap-anywhere">
                    {insight.description}
                  </p>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {data.generatedAt && (
        <div className="mt-3 pt-2 border-t border-pp-border flex flex-wrap items-center justify-between gap-2">
          <span className="text-[10px] text-pp-fg-muted">
            {t('updated', { time: formatWallTime(data.generatedAt, { seconds: true }) })}
          </span>
          <span className="text-[10px] text-pp-accent flex items-center gap-1">
            <Sparkles size={9} /> {t('poweredBy')}
          </span>
        </div>
      )}
    </div>
  )
}
