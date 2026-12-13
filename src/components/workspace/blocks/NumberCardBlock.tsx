'use client'

import Link from 'next/link'
import { useFormatting } from '@/hooks/useFormatting'
import type { NumberCardBlock as NumberCardBlockType, MetricValues } from '@/lib/workspace/types'
import { getIcon } from '../icon-map'

// The card fill is a colour the user picks for the widget, so it is data, not chrome: it stays the
// same in light and dark, and the text on it stays white.
const COLOR_CLASSES: Record<string, { bg: string; light: string }> = {
  blue: { bg: 'bg-gradient-to-br from-blue-500 to-blue-600', light: 'bg-blue-400/20' },
  green: { bg: 'bg-gradient-to-br from-green-500 to-green-600', light: 'bg-green-400/20' },
  red: { bg: 'bg-gradient-to-br from-red-500 to-red-600', light: 'bg-red-400/20' },
  purple: { bg: 'bg-gradient-to-br from-violet-500 to-purple-600', light: 'bg-violet-400/20' },
  amber: { bg: 'bg-gradient-to-br from-amber-500 to-amber-600', light: 'bg-amber-400/20' },
  orange: { bg: 'bg-gradient-to-br from-orange-500 to-orange-600', light: 'bg-orange-400/20' },
  violet: { bg: 'bg-gradient-to-br from-violet-500 to-violet-600', light: 'bg-violet-400/20' },
  emerald: { bg: 'bg-gradient-to-br from-emerald-500 to-emerald-600', light: 'bg-emerald-400/20' },
  slate: { bg: 'bg-gradient-to-br from-slate-500 to-slate-600', light: 'bg-slate-400/20' },
}

// Metrics whose value is an amount of money in the company currency. Cards saved before
// `money` existed carry no flag (or the legacy 'Rs' prefix), so the metric decides too.
const MONEY_METRIC_KEYS = new Set(['today_sales_total', 'month_sales_total', 'monthly_revenue'])

interface NumberCardBlockProps {
  block: NumberCardBlockType
  metrics: MetricValues
  loading: boolean
}

export function NumberCardBlock({ block, metrics, loading }: NumberCardBlockProps) {
  const { label, metricKey, color, href, icon, prefix, money } = block.data
  // The formatting of the screen: the amount is read by the shared layer, so
  // the decimals of the currency and the grouping of the language are the
  // ones of the context of the card.
  const formatting = useFormatting()
  const Icon = getIcon(icon)
  const colors = COLOR_CLASSES[color] || COLOR_CLASSES.blue
  const rawValue = metrics[metricKey]?.value
  const value = typeof rawValue === 'number' ? rawValue : undefined
  const isMoney = Boolean(money) || prefix === 'Rs' || MONEY_METRIC_KEYS.has(metricKey)
  const displayPrefix = isMoney ? undefined : prefix

  return (
    <Link
      href={href}
      // eslint-disable-next-line custom-rules/no-raw-palette -- fixed widget colour: white on the fill the user picked
      className={`min-h-[44px] xl:min-h-0 flex items-center gap-3 px-4 py-3 ${colors.bg} rounded-md hover:opacity-90 transition-all hover:shadow-md text-white min-w-0 w-full`}
    >
      <div className={`w-10 h-10 ${colors.light} rounded flex items-center justify-center flex-shrink-0`}>
        {/* eslint-disable-next-line react-hooks/static-components, custom-rules/no-raw-palette -- fixed widget colour: white on the fill the user picked */}
        <Icon className="w-5 h-5 text-white" strokeWidth={1.5} />
      </div>
      <div className="min-w-0">
        {loading ? (
          // eslint-disable-next-line custom-rules/no-raw-palette -- fixed widget colour: white on the fill the user picked
          <div className="h-7 w-14 bg-white/20 rounded animate-pulse" />
        ) : (
          <p className="text-xl font-bold truncate">
            {displayPrefix && <span className="text-base font-semibold me-1">{displayPrefix}</span>}
            {value !== undefined
              ? isMoney
                ? formatting.formatMoney(value, { symbol: true })
                : formatting.formatCount(value)
              : '-'}
          </p>
        )}
        {/* eslint-disable-next-line custom-rules/no-raw-palette -- fixed widget colour: white on the fill the user picked */}
        <p className="text-[11px] text-white/80 font-medium truncate">{label}</p>
      </div>
    </Link>
  )
}
