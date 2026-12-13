'use client'

import { useFormatting } from '@/hooks/useFormatting'
import { useState, useEffect, useCallback } from 'react'
import { Bookmark, Trash2, ExternalLink, Loader2 } from 'lucide-react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { toast } from '@/components/ui/toast'

interface SavedReport {
  id: string
  name: string
  reportType: string
  filters: Record<string, unknown>
  isPublic: boolean
  createdAt: string
}

// The route of each report type. The segments are the routes of the app, so
// they never change.
const REPORT_TYPE_PATHS: Record<string, string> = {
  profit_and_loss: 'profit-and-loss',
  balance_sheet: 'balance-sheet',
  trial_balance: 'trial-balance',
  cash_flow: 'cash-flow',
  accounts_receivable: 'accounts-receivable',
  accounts_payable: 'accounts-payable',
  sales_summary: 'sales-summary',
  sales_by_item: 'sales-by-item',
  sales_by_customer: 'sales-by-customer',
  daily_sales: 'daily-sales',
  payment_collection: 'payment-collection',
  tax_report: 'tax-report',
  stock_balance: 'stock-balance',
  stock_movement: 'stock-movement',
  purchase_summary: 'purchase-summary',
  purchase_by_supplier: 'purchase-by-supplier',
  item_profitability: 'item-profitability',
  service_revenue: 'service-revenue',
  technician_performance: 'technician-performance',
  table_turnover: 'table-turnover',
  menu_performance: 'menu-performance',
  category_sales: 'category-sales',
  item_velocity: 'item-velocity',
}

// The report type codes the screen knows, with the name of the message
// that carries the visible label of each one. The codes stay the keys: they
// are what the report carries and what the route of the report is built from.
const REPORT_TYPE_LABEL_KEYS: Record<string, string> = {
  profit_and_loss: 'profitAndLoss',
  balance_sheet: 'balanceSheet',
  trial_balance: 'trialBalance',
  cash_flow: 'cashFlow',
  accounts_receivable: 'accountsReceivable',
  accounts_payable: 'accountsPayable',
  sales_summary: 'salesSummary',
  sales_by_item: 'salesByItem',
  sales_by_customer: 'salesByCustomer',
  daily_sales: 'dailySales',
  payment_collection: 'paymentCollection',
  tax_report: 'taxReport',
  stock_balance: 'stockBalance',
  stock_movement: 'stockMovement',
  purchase_summary: 'purchaseSummary',
  purchase_by_supplier: 'purchaseBySupplier',
  item_profitability: 'itemProfitability',
  service_revenue: 'serviceRevenue',
  technician_performance: 'technicianPerformance',
  table_turnover: 'tableTurnover',
  menu_performance: 'menuPerformance',
  category_sales: 'categorySales',
  item_velocity: 'itemVelocity',
}

export default function SavedReportsPage() {
  const t = useTranslations('reports.savedReports')
  const formatting = useFormatting()
  const { tenantSlug } = useCompany()
  const [reports, setReports] = useState<SavedReport[]>([])
  const [loading, setLoading] = useState(true)

  const fetchReports = useCallback(async () => {
    try {
      const res = await fetch('/api/saved-reports')
      if (res.ok) setReports(await res.json())
    } catch { /* ignore */ }
    finally { setLoading(false) }
  }, [])

  useEffect(() => { fetchReports() }, [fetchReports])

  async function handleDelete(id: string) {
    if (!confirm(t('messages.deleteConfirm'))) return
    try {
      const res = await fetch(`/api/saved-reports/${id}`, { method: 'DELETE' })
      if (res.ok) {
        setReports((prev) => prev.filter((r) => r.id !== id))
        toast.success(t('messages.deleted'))
      } else {
        toast.error(t('messages.failedToDelete'))
      }
    } catch {
      toast.error(t('messages.errorDeleting'))
    }
  }

  function buildReportUrl(report: SavedReport): string {
    const path = REPORT_TYPE_PATHS[report.reportType]
    if (!path) return '#'
    const params = new URLSearchParams()
    params.set('savedReportId', report.id)
    if (report.filters) {
      Object.entries(report.filters).forEach(([key, value]) => {
        if (value !== undefined && value !== null && value !== '') {
          params.set(key, String(value))
        }
      })
    }
    return `/c/${tenantSlug}/accounting/reports/${path}?${params}`
  }

  // The name of a report type: the code is what the report carries and the
  // label is translated. A type the screen does not know keeps its code.
  function reportTypeLabel(reportType: string): string {
    const code = REPORT_TYPE_LABEL_KEYS[reportType]
    if (!code) return reportType
    return t(`reportTypes.${code}` as Parameters<typeof t>[0])
  }

  // Group by report type
  const grouped = reports.reduce<Record<string, SavedReport[]>>((acc, r) => {
    const code = r.reportType
    if (!acc[code]) acc[code] = []
    acc[code].push(r)
    return acc
  }, {})

  return (
    <div className="space-y-4 p-4 max-w-5xl mx-auto">
      <div className="flex items-center gap-3">
        <Bookmark size={24} className="text-pp-primary" />
        <h1 className="text-xl font-semibold text-pp-fg">{t('title')}</h1>
      </div>

      {loading && (
        <div className="bg-pp-surface rounded border border-pp-border p-12 text-center">
          <Loader2 size={32} className="mx-auto mb-3 text-pp-primary animate-spin" />
          <p className="text-pp-fg-muted">{t('messages.loading')}</p>
        </div>
      )}

      {!loading && reports.length === 0 && (
        <div className="bg-pp-surface rounded border border-pp-border p-12 text-center">
          <Bookmark size={40} className="mx-auto mb-3 text-pp-fg-muted" />
          <p className="text-pp-fg-muted">{t('messages.empty')}</p>
        </div>
      )}

      {!loading && Object.entries(grouped).map(([reportType, items]) => (
        <div key={reportType} className="bg-pp-surface rounded border border-pp-border">
          <div className="px-4 py-3 border-b border-pp-border">
            <h3 className="text-sm font-semibold text-pp-fg-soft">{reportTypeLabel(reportType)}</h3>
          </div>
          <div className="divide-y divide-pp-border">
            {items.map((report) => (
              <div key={report.id} className="px-4 py-3 flex items-center justify-between hover:bg-pp-surface-2 transition-colors">
                <div>
                  <p className="text-sm font-medium text-pp-fg">{report.name}</p>
                  <p className="text-xs text-pp-fg-muted mt-0.5">
                    {t('messages.savedOn', { date: formatting.formatCivilDate(report.createdAt) })}
                    {report.filters && Object.keys(report.filters).length > 0 && (
                      <span className="ms-2">
                        {Object.entries(report.filters)
                          .filter(([, v]) => v)
                          .map(([k, v], index) => (
                            <span key={k}>
                              {index > 0 && ', '}
                              {k}: <bdi dir="ltr">{String(v)}</bdi>
                            </span>
                          ))}
                      </span>
                    )}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Link
                    href={buildReportUrl(report)}
                    className="min-h-[44px] xl:min-h-0 flex items-center gap-1 px-3 py-1.5 text-sm text-pp-info hover:bg-pp-info-soft rounded transition-colors"
                  >
                    <ExternalLink size={14} />
                    {t('messages.open')}
                  </Link>
                  <button
                    onClick={() => handleDelete(report.id)}
                    aria-label={t('messages.delete')}
                    title={t('messages.delete')}
                    className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1.5 text-pp-fg-muted hover:text-pp-danger transition-colors"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
