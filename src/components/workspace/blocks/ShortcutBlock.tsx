'use client'

import Link from 'next/link'
import { Plus } from 'lucide-react'
import type { ShortcutBlock as ShortcutBlockType, MetricValues } from '@/lib/workspace/types'
import { getIcon } from '../icon-map'

const COLOR_BG: Record<string, string> = {
  blue: 'bg-pp-primary',
  green: 'bg-pp-success',
  red: 'bg-pp-danger',
  purple: 'bg-pp-accent',
  amber: 'bg-pp-warning',
  violet: 'bg-pp-accent',
  emerald: 'bg-pp-success',
  slate: 'bg-pp-border-strong',
}

interface ShortcutBlockProps {
  block: ShortcutBlockType
  metrics: MetricValues
  colorScheme: string
  onAddShortcut?: () => void
}

export function ShortcutBlock({ block, metrics, colorScheme, onAddShortcut }: ShortcutBlockProps) {
  const { shortcuts } = block.data

  const schemeClasses: Record<string, { bg: string; border: string; hover: string; text: string; iconBg: string }> = {
    blue: { bg: 'bg-pp-info-soft/50', border: 'border-pp-primary', hover: 'hover:bg-pp-info-soft/70 hover:border-pp-info', text: 'text-pp-primary', iconBg: 'bg-pp-primary' },
    green: { bg: 'bg-pp-success-soft/50', border: 'border-pp-success', hover: 'hover:bg-pp-success-soft/70 hover:border-pp-success', text: 'text-pp-success', iconBg: 'bg-pp-success' },
    violet: { bg: 'bg-pp-accent-soft/50', border: 'border-pp-accent', hover: 'hover:bg-pp-accent-soft/70 hover:border-pp-accent', text: 'text-pp-accent', iconBg: 'bg-pp-accent' },
    amber: { bg: 'bg-pp-warning-soft/50', border: 'border-pp-warning', hover: 'hover:bg-pp-warning-soft/70 hover:border-pp-warning', text: 'text-pp-warning', iconBg: 'bg-pp-warning' },
    emerald: { bg: 'bg-pp-success-soft/50', border: 'border-pp-success', hover: 'hover:bg-pp-success-soft/70 hover:border-pp-success', text: 'text-pp-success', iconBg: 'bg-pp-success' },
    slate: { bg: 'bg-pp-surface-2/50', border: 'border-pp-border', hover: 'hover:bg-pp-surface-2/70 hover:border-pp-border', text: 'text-pp-fg-soft', iconBg: 'bg-pp-border-strong' },
  }

  const scheme = schemeClasses[colorScheme] || schemeClasses.blue

  return (
    <div className="bg-pp-surface rounded-md border border-pp-border overflow-hidden w-full">
      <div className="px-4 py-2 border-b border-pp-border">
        <h2 className="text-[11px] font-semibold text-pp-fg-muted uppercase tracking-wider">
          Shortcuts
        </h2>
      </div>
      <div className="p-3">
        <div className="flex flex-wrap gap-2">
          {shortcuts.map((shortcut) => {
            const Icon = getIcon(shortcut.icon)
            const rawBadge = shortcut.countMetricKey ? metrics[shortcut.countMetricKey]?.value : undefined
            const badgeValue = typeof rawBadge === 'number' ? rawBadge : undefined

            return (
              <Link
                key={shortcut.href + shortcut.label}
                href={shortcut.href}
                className={`min-h-[44px] xl:min-h-0 relative flex items-center gap-2 px-3 py-2 rounded border ${scheme.bg} ${scheme.border} ${scheme.hover} transition-all duration-150 group`}
              >
                {badgeValue !== undefined && badgeValue > 0 && (
                  <span className="absolute -top-1.5 -end-1.5 min-w-[18px] h-[18px] px-1 bg-pp-danger text-pp-primary-fg text-[10px] font-bold rounded-full flex items-center justify-center shadow-sm">
                    {badgeValue > 99 ? '99+' : badgeValue}
                  </span>
                )}
                <div className={`w-7 h-7 ${shortcut.color ? COLOR_BG[shortcut.color] || scheme.iconBg : scheme.iconBg} rounded-md flex items-center justify-center flex-shrink-0`}>
                  <Icon className="w-3.5 h-3.5 text-pp-primary-fg" strokeWidth={2} />
                </div>
                <span className={`text-xs font-medium ${scheme.text} whitespace-nowrap`}>
                  {shortcut.label}
                </span>
              </Link>
            )
          })}

          {/* Add shortcut button */}
          {onAddShortcut && (
            <button
              type="button"
              onClick={onAddShortcut}
              className={`min-h-[44px] xl:min-h-0 inline-flex items-center justify-center flex items-center gap-2 px-3 py-2 rounded border-2 border-dashed ${scheme.border} hover:border-pp-border transition-all duration-150 group`}
            >
              <div className="w-7 h-7 rounded-md bg-pp-surface-2 flex items-center justify-center flex-shrink-0 group-hover:bg-pp-surface-3 transition-colors">
                <Plus className="w-3.5 h-3.5 text-pp-fg-muted" strokeWidth={2} />
              </div>
              <span className="text-xs font-medium text-pp-fg-muted whitespace-nowrap group-hover:text-pp-fg-muted transition-colors">
                Add
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
