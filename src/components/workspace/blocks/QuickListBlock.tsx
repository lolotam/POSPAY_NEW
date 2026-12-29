'use client'

import { useState, useEffect, useRef } from 'react'
import Link from 'next/link'
import { ChevronRight, Loader2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import type { QuickListBlock as QuickListBlockType, QuickListData } from '@/lib/workspace/types'
import { useFormatting } from '@/hooks/useFormatting'
import { usePageReadLifecycle } from '../usePageReadLifecycle'
import type { Formatting } from '@/i18n/formatting'

interface QuickListBlockProps {
  block: QuickListBlockType
  basePath: string
  refreshKey?: number
}

function formatValue(value: unknown, type: string | undefined, formatting: Formatting): string {
  if (value === null || value === undefined) return '-'

  // Guard against objects being rendered directly
  if (typeof value === 'object' && !(value instanceof Date)) {
    try { return JSON.stringify(value) } catch { return '-' }
  }

  if (type === 'currency') {
    return formatting.formatMoney(value as string | number, { symbol: true })
  }

  if (type === 'date') {
    return formatting.formatCivilDate(value as string | Date)
  }

  if (type === 'number') return formatting.formatQuantity(value as string | number)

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
  invoice_created: 'bg-pp-accent-soft text-pp-accent-soft-fg',
} as const

const columnKeys = {
  invoiceNo: 'invoiceNo',
  customerName: 'customer',
  total: 'total',
  originalTotal: 'total',
  status: 'status',
  createdAt: 'date',
  scheduledDate: 'date',
  vehiclePlate: 'vehicle',
  phone: 'phone',
  email: 'email',
  estimateNo: 'estimateNo',
  serviceName: 'service',
  currentStock: 'stock',
  minStock: 'min',
  warehouseName: 'warehouse',
} as const

function getColumnKey(column: string, list: string) {
  if (column === 'name') return list === 'low_stock_items' ? 'item' : 'name'
  if (column === 'orderNo') return list === 'recent_purchase_orders' ? 'purchaseOrderNo' : 'orderNo'
  if (Object.hasOwn(columnKeys, column)) return columnKeys[column as keyof typeof columnKeys]
  return null
}

type KnownStatusKey = keyof typeof statusColors

function isKnownStatus(status: string): status is KnownStatusKey {
  return Object.prototype.hasOwnProperty.call(statusColors, status)
}

export function QuickListBlock({ block, basePath, refreshKey }: QuickListBlockProps) {
  const t = useTranslations('workspace')
  const formatting = useFormatting()
  const { title, listKey, limit = 5, href } = block.data
  const [data, setData] = useState<QuickListData | null>(null)
  const [loading, setLoading] = useState(true)
  const [resumeKey, setResumeKey] = useState(0)
  const requestIdRef = useRef(0)
  const controllerRef = useRef<AbortController | null>(null)
  const pageHiddenRef = useRef(false)

  usePageReadLifecycle(
    () => {
      pageHiddenRef.current = true
      requestIdRef.current += 1
      controllerRef.current?.abort()
      controllerRef.current = null
    },
    () => {
      pageHiddenRef.current = false
      setResumeKey(key => key + 1)
    },
  )

  useEffect(() => {
    if (pageHiddenRef.current) return
    const controller = new AbortController()
    const requestId = ++requestIdRef.current
    controllerRef.current = controller
    const isCurrent = () =>
      requestIdRef.current === requestId && !controller.signal.aborted

    async function fetchData() {
      try {
        const res = await fetch(`/api/workspace/quick-list?key=${listKey}&limit=${limit}`, {
          signal: controller.signal,
        })
        if (!isCurrent()) return
        if (res.ok) {
          const result = await res.json()
          if (!isCurrent()) return
          setData(result)
        } else {
          console.error(`Failed to fetch quick list '${listKey}' (${res.status})`)
        }
      } catch (error) {
        if (isCurrent()) console.error('Failed to fetch quick list:', error)
      } finally {
        if (isCurrent()) {
          if (controllerRef.current === controller) controllerRef.current = null
          setLoading(false)
        } else if (controllerRef.current === controller) {
          controllerRef.current = null
        }
      }
    }

    void fetchData()
    return () => {
      requestIdRef.current += 1
      controller.abort()
      if (controllerRef.current === controller) controllerRef.current = null
    }
  }, [listKey, limit, refreshKey, resumeKey])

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
                {data.columns.map((col) => {
                  const key = getColumnKey(col.key, listKey)
                  return (
                    <th
                      key={col.key}
                      className="px-4 py-2 text-start text-xs font-medium text-pp-fg-muted"
                    >
                      {key ? t(`blocks.columns.${key}`) : col.label}
                    </th>
                  )
                })}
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
                                : formatValue(val, col.type, formatting)}
                            </span>
                          </td>
                        )
                      }
                      return (
                        <td key={col.key} className="px-4 py-2.5 text-pp-fg-soft truncate max-w-[200px]">
                          {formatValue(val, col.type, formatting)}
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
