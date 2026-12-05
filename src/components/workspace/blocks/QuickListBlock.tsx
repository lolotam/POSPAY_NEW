'use client'

import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { ChevronRight, Loader2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import type { QuickListBlock as QuickListBlockType, QuickListData } from '@/lib/workspace/types'
import { useCurrency } from '@/hooks/useCurrency'
import { displayMoney } from '@/lib/utils/money-values'

interface QuickListBlockProps {
  block: QuickListBlockType
  basePath: string
  refreshKey?: number
}

function formatValue(value: unknown, type: string | undefined, currency: string): string {
  if (value === null || value === undefined) return '-'

  // Guard against objects being rendered directly
  if (typeof value === 'object' && !(value instanceof Date)) {
    try { return JSON.stringify(value) } catch { return '-' }
  }

  if (type === 'currency') {
    const num = Number(value)
    return isNaN(num) ? String(value) : displayMoney(num, currency)
  }

  if (type === 'date') {
    const d = value instanceof Date ? value : new Date(value as string)
    if (isNaN(d.getTime())) return String(value)
    return d.toLocaleDateString('en', { month: 'short', day: 'numeric' })
  }

  if (type === 'status') {
    const str = String(value)
    return str.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
  }

  return String(value)
}

const statusColors = {
  completed: 'bg-pp-success-soft text-pp-success',
  paid: 'bg-pp-success-soft text-pp-success',
  active: 'bg-pp-success-soft text-pp-success',
  confirmed: 'bg-pp-info-soft text-pp-info',
  scheduled: 'bg-pp-info-soft text-pp-info',
  submitted: 'bg-pp-info-soft text-pp-info',
  pending: 'bg-pp-warning-soft text-pp-warning',
  draft: 'bg-pp-surface-2 text-pp-fg-soft',
  in_progress: 'bg-pp-warning-soft text-pp-warning',
  under_review: 'bg-pp-accent-soft text-pp-accent-soft-fg',
  approved: 'bg-pp-success-soft text-pp-success',
  cancelled: 'bg-pp-danger-soft text-pp-danger',
  void: 'bg-pp-danger-soft text-pp-danger',
  rejected: 'bg-pp-danger-soft text-pp-danger',
  arrived: 'bg-pp-info-soft text-pp-info',
  invoiced: 'bg-pp-accent-soft text-pp-accent-soft-fg',
} as const

type KnownStatusKey = keyof typeof statusColors

function isKnownStatus(status: string): status is KnownStatusKey {
  return Object.prototype.hasOwnProperty.call(statusColors, status)
}

export function QuickListBlock({ block, basePath, refreshKey }: QuickListBlockProps) {
  const t = useTranslations('workspace')
  const { currency } = useCurrency()
  const { title, listKey, limit = 5, href } = block.data
  const [data, setData] = useState<QuickListData | null>(null)
  const [loading, setLoading] = useState(true)

  const fetchData = useCallback(async () => {
    try {
      const res = await fetch(`/api/workspace/quick-list?key=${listKey}&limit=${limit}`)
      if (res.ok) {
        const result = await res.json()
        setData(result)
      } else {
        console.error(`Failed to fetch quick list '${listKey}' (${res.status})`)
      }
    } catch (error) {
      console.error('Failed to fetch quick list:', error)
    } finally {
      setLoading(false)
    }
  }, [listKey, limit])

  useEffect(() => {
    fetchData()
  }, [fetchData, refreshKey])

  return (
    <div className="bg-pp-surface rounded-md border border-pp-border overflow-hidden w-full flex flex-col">
      <div className="px-4 py-2 border-b border-pp-border flex items-center justify-between">
        <h3 className="text-[11px] font-semibold text-pp-fg-muted uppercase tracking-wider">
          {title}
        </h3>
        <Link
          href={href}
          className="min-h-[44px] xl:min-h-0 text-xs text-pp-primary hover:underline font-medium flex items-center gap-0.5"
        >
          {t('blocks.viewAll')} <ChevronRight className="w-3 h-3 rtl:-scale-x-100" />
        </Link>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="w-5 h-5 animate-spin text-pp-fg-muted" />
        </div>
      ) : !data || data.rows.length === 0 ? (
        <div className="text-center py-8 text-sm text-pp-fg-muted">
          {t('blocks.noRecords')}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-pp-border">
                {data.columns.map((col) => (
                  <th
                    key={col.key}
                    className="px-4 py-2 text-start text-xs font-medium text-pp-fg-muted"
                  >
                    {col.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row, i) => {
                const id = row.id as string
                // Determine detail link based on list key
                const detailHref = getDetailHref(listKey, id, basePath)

                return (
                  <tr
                    key={id || i}
                    className="border-b border-pp-border hover:bg-pp-surface-2 transition-colors cursor-pointer"
                    onClick={() => {
                      if (detailHref) window.location.href = detailHref
                    }}
                  >
                    {data.columns.map((col) => {
                      const val = row[col.key]
                      if (col.type === 'status') {
                        const statusStr = String(val || '')
                        const knownStatus = isKnownStatus(statusStr)
                        const colorClass = knownStatus ? statusColors[statusStr] : 'bg-pp-surface-2 text-pp-fg-soft'
                        return (
                          <td key={col.key} className="px-4 py-2.5">
                            <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${colorClass}`}>
                              {knownStatus
                                ? t(`blocks.status.${statusStr}`)
                                : formatValue(val, col.type, currency)}
                            </span>
                          </td>
                        )
                      }
                      return (
                        <td key={col.key} className="px-4 py-2.5 text-pp-fg-soft truncate max-w-[200px]">
                          {formatValue(val, col.type, currency)}
                        </td>
                      )
                    })}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function getDetailHref(listKey: string, id: string, basePath: string): string | null {
  const routes: Record<string, string> = {
    recent_sales: '/sales',
    recent_work_orders: '/work-orders',
    recent_customers: '/customers',
    recent_purchase_orders: '/purchase-orders',
    recent_estimates: '/insurance-estimates',
    recent_appointments: '/appointments',
    low_stock_items: '/items',
  }
  const route = routes[listKey]
  if (!route || !id) return null
  return `${basePath}${route}/${id}`
}
