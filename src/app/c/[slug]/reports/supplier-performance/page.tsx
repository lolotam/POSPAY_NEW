'use client'

import { useState, useEffect } from 'react'
import { sumAmounts } from '@/lib/money/balance'
import { compareMoneyExact } from '@/lib/money/money'
import { useFormatting } from '@/hooks/useFormatting'
import Link from 'next/link'
import { Home, ChevronRight, Loader2, TrendingUp } from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { useTranslations } from 'next-intl'

interface SupplierPerformance {
  id: string
  name: string
  totalOrders: number
  totalOrderValue: string
  totalInvoices: number
  totalPurchased: string
  outstandingBalance: string
}

export default function SupplierPerformancePage() {
  const t = useTranslations('reports.supplierPerformance')
  const formatting = useFormatting()
  const tc = useTranslations('reports.common')
  const ts = useTranslations('reports.shell')
  const { tenantSlug, currency } = useCompany()
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [data, setData] = useState<SupplierPerformance[]>([])
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')

  useEffect(() => {
    let current = true
    const controller = new AbortController()
    async function fetchData() {
      setLoading(true)
      setLoadFailed(false)
      setData([])
      try {
        const params = new URLSearchParams()
        if (fromDate) params.set('from', fromDate)
        if (toDate) params.set('to', toDate)
        const res = await fetch(`/api/reports/supplier-performance?${params}`, { signal: controller.signal })
        if (!res.ok) throw new Error('Supplier report request failed')
        const result = await res.json()
        if (current) setData(result)
      } catch {
        if (current) setLoadFailed(true)
      } finally {
        if (current) setLoading(false)
      }
    }
    void fetchData()
    return () => { current = false; controller.abort() }
  }, [fromDate, toDate, tenantSlug])

  const totalOrderValue = sumAmounts(data.map((supplier) => supplier.totalOrderValue), currency)
  const totalPurchased = sumAmounts(data.map((supplier) => supplier.totalPurchased), currency)
  const totalOutstanding = sumAmounts(data.map((supplier) => supplier.outstandingBalance), currency)

  return (
    <div className="space-y-4">
      {/* Breadcrumb */}
      <div className="flex flex-wrap items-center gap-2 text-sm text-pp-fg-muted">
        <Link
          href={`/c/${tenantSlug}/dashboard`}
          aria-label={ts('breadcrumb.dashboard')}
          className="hover:text-pp-fg inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0"
        >
          <Home className="h-4 w-4" />
        </Link>
        <ChevronRight className="h-3 w-3 rtl:-scale-x-100" />
        <span className="text-pp-fg font-medium">{t('title')}</span>
      </div>

      <div>
        <h1 className="text-2xl font-bold text-pp-fg">{t('title')}</h1>
        <p className="text-sm text-pp-fg-muted mt-1">{t('subtitle')}</p>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3 items-end">
        <div className="w-full sm:w-auto">
          <label className="text-xs text-pp-fg-muted">{tc('filters.fromDate')}</label>
          <Input
            type="date"
            data-pospay-input=""
            value={fromDate}
            onValueChange={(value) => setFromDate(value)}
            className="mt-1 flex w-full sm:w-auto h-auto min-h-[44px] xl:h-8 xl:min-h-0 rounded border border-pp-border px-3 py-2 text-[16px] sm:text-[16px] md:text-sm shadow-sm bg-pp-surface text-pp-fg dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-pp-ring focus-visible:border-pp-primary disabled:cursor-not-allowed disabled:opacity-50"
          />
        </div>
        <div className="w-full sm:w-auto">
          <label className="text-xs text-pp-fg-muted">{tc('filters.toDate')}</label>
          <Input
            type="date"
            data-pospay-input=""
            value={toDate}
            onValueChange={(value) => setToDate(value)}
            className="mt-1 flex w-full sm:w-auto h-auto min-h-[44px] xl:h-8 xl:min-h-0 rounded border border-pp-border px-3 py-2 text-[16px] sm:text-[16px] md:text-sm shadow-sm bg-pp-surface text-pp-fg dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-pp-ring focus-visible:border-pp-primary disabled:cursor-not-allowed disabled:opacity-50"
          />
        </div>
        {(fromDate || toDate) && (
          <Button
            type="button"
            data-pospay-button=""
            data-variant="ghost"
            pendingAnnouncement=""
            onClick={() => { setFromDate(''); setToDate('') }}
            className="inline-flex h-auto min-h-[44px] xl:h-8 xl:min-h-0 items-center justify-center gap-2 whitespace-nowrap rounded px-3 py-1.5 text-sm font-medium transition-colors text-pp-fg-muted hover:bg-pp-surface-2 hover:text-pp-fg active:bg-pp-surface-3 dark:hover:bg-pp-surface-2 dark:hover:text-pp-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-60"
          >
            {t('filters.clear')}
          </Button>
        )}
      </div>

      {/* Summary cards */}
      {!loading && !loadFailed && <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="bg-pp-surface rounded border border-pp-border p-4">
          <p className="text-xs text-pp-fg-muted">{t('summary.activeSuppliers')}</p>
          <p className="text-2xl font-bold text-pp-fg mt-1">{data.length}</p>
        </div>
        <div className="bg-pp-surface rounded border border-pp-border p-4">
          <p className="text-xs text-pp-fg-muted">{t('summary.totalOrderValue')}</p>
          <p className="text-2xl font-bold text-pp-fg mt-1">{formatting.formatMoney(totalOrderValue, { symbol: true })}</p>
        </div>
        <div className="bg-pp-surface rounded border border-pp-border p-4">
          <p className="text-xs text-pp-fg-muted">{t('summary.totalPurchased')}</p>
          <p className="text-2xl font-bold text-pp-fg mt-1">{formatting.formatMoney(totalPurchased, { symbol: true })}</p>
        </div>
        <div className="bg-pp-surface rounded border border-pp-border p-4">
          <p className="text-xs text-pp-fg-muted">{t('summary.outstandingBalance')}</p>
          <p className="text-2xl font-bold text-pp-danger mt-1">{formatting.formatMoney(totalOutstanding, { symbol: true })}</p>
        </div>
      </div>}

      {/* Table */}
      <div className="bg-pp-surface rounded border border-pp-border">
        <div className="min-w-0 max-w-full overflow-auto max-h-[70dvh]">
          <table className="w-full text-xs md:text-sm">
            <thead className="sticky top-0 z-10 bg-pp-surface-2">
              <tr className="border-b border-pp-border bg-pp-surface-2">
                <th className="text-start px-4 py-3 font-medium text-pp-fg-muted">{t('columns.supplier')}</th>
                <th className="text-end px-4 py-3 font-medium text-pp-fg-muted">{t('columns.orders')}</th>
                <th className="text-end px-4 py-3 font-medium text-pp-fg-muted">{t('columns.orderValue')}</th>
                <th className="text-end px-4 py-3 font-medium text-pp-fg-muted">{t('columns.invoices')}</th>
                <th className="text-end px-4 py-3 font-medium text-pp-fg-muted">{t('columns.purchased')}</th>
                <th className="text-end px-4 py-3 font-medium text-pp-fg-muted">{t('columns.outstanding')}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center text-pp-fg-muted">
                    <Loader2 className="h-5 w-5 animate-spin mx-auto mb-2" />
                    {t('messages.loading')}
                  </td>
                </tr>
              ) : loadFailed ? (
                <tr><td colSpan={6} className="px-4 py-12 text-center text-pp-danger" role="alert">{t('messages.loadFailed')}</td></tr>
              ) : data.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center text-pp-fg-muted">
                    <TrendingUp className="h-8 w-8 mx-auto mb-2 opacity-50" />
                    <p>{t('messages.empty')}</p>
                  </td>
                </tr>
              ) : (
                data.map(s => (
                  <tr key={s.id} className="border-b border-pp-border hover:bg-pp-surface-2">
                    <td className="px-4 py-3 font-medium text-pp-fg">{s.name}</td>
                    <td className="px-4 py-3 text-end">{formatting.formatCount(s.totalOrders)}</td>
                    <td className="px-4 py-3 text-end">{formatting.formatMoney(s.totalOrderValue, { symbol: true })}</td>
                    <td className="px-4 py-3 text-end">{formatting.formatCount(s.totalInvoices)}</td>
                    <td className="px-4 py-3 text-end">{formatting.formatMoney(s.totalPurchased, { symbol: true })}</td>
                    <td className="px-4 py-3 text-end">
                      <span className={compareMoneyExact(s.outstandingBalance, 0) > 0 ? 'text-pp-danger' : 'text-pp-success'}>
                        {formatting.formatMoney(s.outstandingBalance, { symbol: true })}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
